import { z } from 'zod';

import { classifyConnectorError, ConnectorError } from '../errors.js';
import { computeSha256Hex, inferSchemaFromRecords } from '../resilience.js';
import { validateSecretReference } from '../secrets.js';
import type {
  ConnectionResult,
  ConnectorCapabilities,
  ConnectorContext,
  DataFormat,
  MunicipalConnector,
  SourceRecord,
  SourceRecordBatch,
  SourceSchema,
  SyncCheckpointState,
  ValidationIssue,
  ValidationResult,
} from '../types.js';

export const restApiConnectorConfigSchema = z.object({
  baseUrl: z.url(),
  endpointPath: z.string().min(1).max(300),
  healthPath: z.string().min(1).max(300).optional(),
  allowedHosts: z.array(z.string().min(1).max(200)).min(1),
  authType: z
    .enum(['none', 'api_key', 'bearer_token', 'basic', 'oauth2_client_credentials', 'custom_header'])
    .default('none'),
  secretRef: z.string().max(200).optional(),
  apiKeyHeader: z.string().min(1).max(80).default('x-api-key'),
  customHeaderName: z.string().min(1).max(80).optional(),
  oauthTokenUrl: z.url().optional(),
  oauthClientId: z.string().min(1).max(160).optional(),
  oauthScope: z.string().max(200).optional(),
  paginationStrategy: z.enum(['none', 'page', 'offset', 'cursor', 'link_header']).default('page'),
  pageParam: z.string().min(1).max(60).default('page'),
  pageSizeParam: z.string().min(1).max(60).default('pageSize'),
  cursorParam: z.string().min(1).max(60).default('cursor'),
  pageSize: z.number().int().min(1).max(5_000).default(100),
  maxPages: z.number().int().min(1).max(1_000).default(100),
  recordsPath: z.string().max(200).default('data'),
  nextCursorPath: z.string().max(200).optional(),
  idField: z.string().min(1).max(120).default('id'),
  updatedAtField: z.string().max(120).optional(),
  incrementalParam: z.string().max(80).optional(),
  entityType: z.string().min(1).max(120).default('record'),
  queryParams: z.record(z.string(), z.string()).optional(),
  isSynthetic: z.boolean().default(false),
});

export type RestApiConnectorConfig = z.infer<typeof restApiConnectorConfigSchema>;

function readNestedPath(obj: unknown, dotPath: string): unknown {
  if (!dotPath) return obj;
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const segment of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(segment.trim());
    if (match?.[1]) return match[1];
  }
  return null;
}

function joinUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path;
  return new URL(normalizedPath, normalizedBase).toString();
}

/**
 * Reusable read-only REST API connector supporting pagination (page/offset/cursor/Link header),
 * incremental watermarks, conditional ETag requests, auth via SecretResolver, SSRF/DNS-rebinding
 * defense, retry/backoff, rate limiting, and circuit breaker protection.
 */
export class RestApiConnector implements MunicipalConnector<RestApiConnectorConfig> {
  readonly connectorType = 'rest_api' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: true,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  async validateConfiguration(context: ConnectorContext<RestApiConnectorConfig>): Promise<ValidationResult> {
    const parsed = restApiConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return {
        valid: false,
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.') || '$',
          message: i.message,
        })),
      };
    }

    const cfg = parsed.data;
    const issues: ValidationIssue[] = [];

    if (cfg.authType !== 'none') {
      if (!cfg.secretRef) {
        issues.push({ path: 'secretRef', message: `authType "${cfg.authType}" requires a secretRef.` });
      } else {
        const refCheck = validateSecretReference(cfg.secretRef);
        if (!refCheck.valid) {
          issues.push({ path: 'secretRef', message: refCheck.reason ?? 'Invalid secretRef.' });
        }
      }
    }

    if (cfg.authType === 'custom_header' && !cfg.customHeaderName) {
      issues.push({ path: 'customHeaderName', message: 'custom_header auth requires customHeaderName.' });
    }

    if (cfg.authType === 'oauth2_client_credentials' && (!cfg.oauthTokenUrl || !cfg.oauthClientId)) {
      issues.push({
        path: 'oauthTokenUrl',
        message: 'oauth2_client_credentials requires oauthTokenUrl and oauthClientId.',
      });
    }

    try {
      await context.http.assertUrlAllowed(joinUrl(cfg.baseUrl, cfg.endpointPath));
    } catch (err) {
      issues.push({
        path: 'baseUrl',
        message: err instanceof Error ? err.message : 'Endpoint URL failed SSRF validation.',
      });
    }

    return { valid: issues.length === 0, issues };
  }

  async testConnection(context: ConnectorContext<RestApiConnectorConfig>): Promise<ConnectionResult> {
    const checkedAt = new Date().toISOString();
    const validation = await this.validateConfiguration(context);
    if (!validation.valid) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: validation.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        checkedAt,
      };
    }

    const cfg = restApiConnectorConfigSchema.parse(context.config);
    const probeUrl = joinUrl(cfg.baseUrl, cfg.healthPath ?? cfg.endpointPath);

    try {
      const headers = await this.buildAuthHeaders(context, cfg);
      const res = await context.http.request(probeUrl, {
        method: 'GET',
        headers: { accept: 'application/json', ...headers },
        ...(context.signal ? { signal: context.signal } : {}),
      });
      return {
        connected: true,
        status: 'healthy',
        latencyMs: res.latencyMs,
        httpStatus: res.status,
        message: `Connected to ${new URL(probeUrl).hostname} (HTTP ${res.status} in ${res.latencyMs}ms).`,
        checkedAt,
        details: { attempts: res.attempts },
      };
    } catch (err) {
      const classified = classifyConnectorError(err);
      return {
        connected: false,
        status: classified.code === 'RATE_LIMITED' ? 'degraded' : 'failing',
        latencyMs: 0,
        ...(classified.httpStatus !== undefined ? { httpStatus: classified.httpStatus } : {}),
        message: `[${classified.code}] ${classified.message}`,
        checkedAt,
        details: { errorCode: classified.code, retryable: classified.retryable },
      };
    }
  }

  async discoverSchema(context: ConnectorContext<RestApiConnectorConfig>): Promise<SourceSchema> {
    const cfg = restApiConnectorConfigSchema.parse(context.config);
    const headers = await this.buildAuthHeaders(context, cfg);
    const url = new URL(joinUrl(cfg.baseUrl, cfg.endpointPath));
    url.searchParams.set(cfg.pageSizeParam, String(Math.min(cfg.pageSize, 25)));
    if (cfg.paginationStrategy === 'page') url.searchParams.set(cfg.pageParam, '1');
    if (cfg.paginationStrategy === 'offset') url.searchParams.set(cfg.pageParam, '0');

    const res = await context.http.request(url.toString(), {
      method: 'GET',
      headers: { accept: 'application/json', ...headers },
      ...(context.signal ? { signal: context.signal } : {}),
    });

    const records = this.extractRecordsArray(res.bodyText, cfg.recordsPath);
    return inferSchemaFromRecords(cfg.entityType, records);
  }

  async *fetchRecords(
    context: ConnectorContext<RestApiConnectorConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const validation = await this.validateConfiguration(context);
    if (!validation.valid) {
      throw new ConnectorError(
        'CONFIG_INVALID',
        validation.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        { retryable: false },
      );
    }

    const cfg = restApiConnectorConfigSchema.parse(context.config);
    const authHeaders = await this.buildAuthHeaders(context, cfg);

    let page = Math.max(1, (checkpoint?.lastPage ?? 0) + 1);
    let offset = checkpoint?.lastPage ? checkpoint.lastPage * cfg.pageSize : 0;
    let cursor: string | null = checkpoint?.cursor ?? null;
    let nextLinkUrl: string | null = null;
    let latestWatermark: string | null = checkpoint?.watermarkTimestamp ?? null;
    let batchIndex = 0;

    for (let pageCount = 0; pageCount < cfg.maxPages; pageCount += 1) {
      let requestUrl: URL;
      if (cfg.paginationStrategy === 'link_header' && nextLinkUrl) {
        requestUrl = new URL(nextLinkUrl);
      } else {
        requestUrl = new URL(joinUrl(cfg.baseUrl, cfg.endpointPath));
        if (cfg.queryParams) {
          for (const [k, v] of Object.entries(cfg.queryParams)) {
            requestUrl.searchParams.set(k, v);
          }
        }
        if (cfg.incrementalParam && checkpoint?.watermarkTimestamp) {
          requestUrl.searchParams.set(cfg.incrementalParam, checkpoint.watermarkTimestamp);
        }
        if (cfg.paginationStrategy === 'page') {
          requestUrl.searchParams.set(cfg.pageParam, String(page));
          requestUrl.searchParams.set(cfg.pageSizeParam, String(cfg.pageSize));
        } else if (cfg.paginationStrategy === 'offset') {
          requestUrl.searchParams.set(cfg.pageParam, String(offset));
          requestUrl.searchParams.set(cfg.pageSizeParam, String(cfg.pageSize));
        } else if (cfg.paginationStrategy === 'cursor') {
          requestUrl.searchParams.set(cfg.pageSizeParam, String(cfg.pageSize));
          if (cursor) requestUrl.searchParams.set(cfg.cursorParam, cursor);
        }
      }

      const headers: Record<string, string> = { accept: 'application/json', ...authHeaders };
      if (pageCount === 0 && checkpoint?.etag) {
        headers['if-none-match'] = checkpoint.etag;
      }

      const res = await context.http.request(requestUrl.toString(), {
        method: 'GET',
        headers,
        ...(context.signal ? { signal: context.signal } : {}),
      });

      if (res.status === 304) {
        return;
      }

      const parsedJson = this.parseJsonObject(res.bodyText);
      const rawRecords = this.extractRecordsFromParsed(parsedJson, cfg.recordsPath);
      if (rawRecords.length === 0) {
        return;
      }

      const records: SourceRecord[] = rawRecords.map((row, idx) => {
        const rawId = row[cfg.idField];
        const externalId =
          typeof rawId === 'string' || typeof rawId === 'number'
            ? String(rawId)
            : `${context.connectorCode}-b${batchIndex}-r${idx}`;
        const rawTs = cfg.updatedAtField ? row[cfg.updatedAtField] : undefined;
        const sourceTimestamp = typeof rawTs === 'string' && rawTs.length > 0 ? rawTs : null;
        if (sourceTimestamp && (!latestWatermark || sourceTimestamp > latestWatermark)) {
          latestWatermark = sourceTimestamp;
        }
        return {
          externalId,
          entityType: cfg.entityType,
          sourceTimestamp,
          payload: row,
          isSynthetic: cfg.isSynthetic || row['is_synthetic'] === true,
        };
      });

      const inferred = inferSchemaFromRecords(cfg.entityType, rawRecords);
      const checksumSha256 = computeSha256Hex(res.bodyText);
      const etag = res.headers.get('etag') ?? checkpoint?.etag ?? null;

      let hasMore = false;
      if (cfg.paginationStrategy === 'page') {
        hasMore = rawRecords.length >= cfg.pageSize && pageCount + 1 < cfg.maxPages;
        page += 1;
      } else if (cfg.paginationStrategy === 'offset') {
        hasMore = rawRecords.length >= cfg.pageSize && pageCount + 1 < cfg.maxPages;
        offset += rawRecords.length;
      } else if (cfg.paginationStrategy === 'cursor') {
        const nextCursorVal = cfg.nextCursorPath
          ? readNestedPath(parsedJson, cfg.nextCursorPath)
          : readNestedPath(parsedJson, 'nextCursor');
        cursor = typeof nextCursorVal === 'string' && nextCursorVal.length > 0 ? nextCursorVal : null;
        hasMore = cursor !== null && pageCount + 1 < cfg.maxPages;
      } else if (cfg.paginationStrategy === 'link_header') {
        nextLinkUrl = parseNextLinkHeader(res.headers.get('link'));
        hasMore = nextLinkUrl !== null && pageCount + 1 < cfg.maxPages;
      }

      const nextCheckpoint: SyncCheckpointState = {
        cursor,
        watermarkTimestamp: latestWatermark,
        etag,
        lastPage: cfg.paginationStrategy === 'page' ? page - 1 : batchIndex + 1,
        lastSchemaHash: inferred.schemaHash,
        lastBatchChecksum: checksumSha256,
      };

      yield {
        batchIndex,
        deliveryId: `rest-${context.connectorCode}-p${batchIndex}-${checksumSha256.slice(0, 16)}`,
        records,
        checksumSha256,
        byteSize: Buffer.byteLength(res.bodyText, 'utf8'),
        schemaHash: inferred.schemaHash,
        checkpoint: nextCheckpoint,
        hasMore,
        metadata: {
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          attempts: res.attempts,
          paginationStrategy: cfg.paginationStrategy,
        },
      };

      batchIndex += 1;
      if (!hasMore) {
        return;
      }
    }
  }

  private async buildAuthHeaders(
    context: ConnectorContext<RestApiConnectorConfig>,
    cfg: RestApiConnectorConfig,
  ): Promise<Record<string, string>> {
    if (cfg.authType === 'none') return {};
    if (!cfg.secretRef) {
      throw new ConnectorError('AUTH_FAILED', `Connector "${context.connectorCode}" is missing secretRef.`, {
        retryable: false,
      });
    }
    const secret = await context.secrets.resolve(cfg.secretRef);
    if (!secret) {
      throw new ConnectorError('AUTH_FAILED', `Secret reference "${cfg.secretRef}" could not be resolved.`, {
        retryable: false,
      });
    }

    if (cfg.authType === 'api_key') {
      return { [cfg.apiKeyHeader]: secret };
    }
    if (cfg.authType === 'bearer_token') {
      return { authorization: `Bearer ${secret}` };
    }
    if (cfg.authType === 'basic') {
      const encoded = secret.includes(':') ? Buffer.from(secret, 'utf8').toString('base64') : secret;
      return { authorization: `Basic ${encoded}` };
    }
    if (cfg.authType === 'custom_header') {
      return { [cfg.customHeaderName ?? 'x-custom-auth']: secret };
    }
    // Remaining authType is oauth2_client_credentials
    if (!cfg.oauthTokenUrl || !cfg.oauthClientId) {
      throw new ConnectorError('CONFIG_INVALID', 'OAuth2 configuration incomplete.', { retryable: false });
    }
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cfg.oauthClientId,
      client_secret: secret,
      ...(cfg.oauthScope ? { scope: cfg.oauthScope } : {}),
    });
    const tokenRes = await context.http.request(cfg.oauthTokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
      ...(context.signal ? { signal: context.signal } : {}),
    });
    const parsed = this.parseJsonObject(tokenRes.bodyText) as { access_token?: unknown };
    if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new ConnectorError('AUTH_FAILED', 'OAuth2 token endpoint did not return access_token.', {
        retryable: false,
      });
    }
    return { authorization: `Bearer ${parsed.access_token}` };
  }

  private parseJsonObject(bodyText: string): unknown {
    try {
      return JSON.parse(bodyText) as unknown;
    } catch (err) {
      throw new ConnectorError('PARSE_ERROR', 'Upstream REST response was not valid JSON.', {
        retryable: false,
        cause: err,
      });
    }
  }

  private extractRecordsArray(bodyText: string, recordsPath: string): Record<string, unknown>[] {
    return this.extractRecordsFromParsed(this.parseJsonObject(bodyText), recordsPath);
  }

  private extractRecordsFromParsed(parsed: unknown, recordsPath: string): Record<string, unknown>[] {
    const candidate = Array.isArray(parsed) ? parsed : readNestedPath(parsed, recordsPath);
    if (!Array.isArray(candidate)) {
      throw new ConnectorError('SCHEMA_INVALID', `Expected JSON array at recordsPath "${recordsPath}".`, {
        retryable: false,
      });
    }
    return candidate.filter(
      (item): item is Record<string, unknown> =>
        item !== null && typeof item === 'object' && !Array.isArray(item),
    );
  }
}
