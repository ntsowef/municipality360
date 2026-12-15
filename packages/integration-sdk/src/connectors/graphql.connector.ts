import { z } from 'zod';

import { ConnectorError } from '../errors.js';
import { computeSchemaHash, computeSha256Hex, inferSchemaFromRecords } from '../resilience.js';
import { validateSecretReference } from '../secrets.js';
import type {
  ConnectionResult,
  ConnectorCapabilities,
  ConnectorContext,
  DataFormat,
  GraphQlConnectorConfig,
  GraphQlConnectorInterface,
  SourceRecord,
  SourceRecordBatch,
  SourceSchema,
  SyncCheckpointState,
  ValidationResult,
} from '../types.js';

export const graphQlConnectorConfigSchema = z.object({
  endpointUrl: z.url(),
  allowedHosts: z.array(z.string().min(1)).min(1),
  persistedQueryDocument: z
    .string()
    .min(5)
    .max(20_000)
    .refine(
      (doc) => !/^\s*(mutation|subscription)\b/i.test(doc.replace(/#[^\n]*/g, '')),
      'GraphQL connector is strictly read-only; mutations and subscriptions are forbidden (AGENTS.md C3).',
    ),
  variables: z.record(z.string(), z.unknown()).optional(),
  recordsPath: z.string().min(1).max(160),
  cursorPath: z.string().min(1).max(160).optional(),
  hasNextPagePath: z.string().min(1).max(160).optional(),
  cursorVariableName: z.string().min(1).max(60).default('after'),
  pageSizeVariableName: z.string().min(1).max(60).default('first'),
  pageSize: z.number().int().min(1).max(1_000).default(100),
  maxPages: z.number().int().min(1).max(200).default(50),
  idField: z.string().min(1).max(80).default('id'),
  updatedAtField: z.string().min(1).max(80).optional(),
  entityType: z.string().min(1).max(80).default('record'),
  authType: z.enum(['none', 'api_key', 'bearer_token', 'basic', 'custom_header']).default('none'),
  secretRef: z.string().optional(),
  apiKeyHeader: z.string().default('x-api-key'),
  customAuthHeader: z.string().optional(),
  isSynthetic: z.boolean().default(false),
});

export type ParsedGraphQlConnectorConfig = z.infer<typeof graphQlConnectorConfigSchema>;

function getPath(obj: unknown, dotPath: string): unknown {
  let curr: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (!curr || typeof curr !== 'object' || !Object.prototype.hasOwnProperty.call(curr, part)) {
      return undefined;
    }
    curr = (curr as Record<string, unknown>)[part];
  }
  return curr;
}

function asIdString(val: unknown, fallback: string): string {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (typeof val === 'number') return String(val);
  return fallback;
}

/**
 * Read-only GraphQL API Connector (Phase 3 Sprint 2) enforcing persisted query allow-listing,
 * SSRF/DNS-rebinding protection via `ConnectorHttpClient`, cursor pagination, and secret references.
 */
export class GraphQlConnector implements GraphQlConnectorInterface {
  readonly connectorType = 'graphql' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: true,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  async validateConfiguration(context: ConnectorContext<GraphQlConnectorConfig>): Promise<ValidationResult> {
    const issues: { path: string; message: string }[] = [];
    const parsed = graphQlConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({ path: issue.path.join('.') || 'config', message: issue.message });
      }
      return { valid: false, issues };
    }
    const cfg = parsed.data;
    if (cfg.authType !== 'none') {
      if (!cfg.secretRef) {
        issues.push({ path: 'secretRef', message: `secretRef is required for authType "${cfg.authType}".` });
      } else {
        const refCheck = validateSecretReference(cfg.secretRef);
        if (!refCheck.valid) {
          issues.push({ path: 'secretRef', message: refCheck.reason ?? 'Invalid secret reference.' });
        }
      }
    }
    try {
      await context.http.assertUrlAllowed(cfg.endpointUrl);
    } catch (err) {
      issues.push({
        path: 'endpointUrl',
        message: err instanceof Error ? err.message : 'Endpoint URL blocked by SSRF guard.',
      });
    }
    return { valid: issues.length === 0, issues };
  }

  async testConnection(context: ConnectorContext<GraphQlConnectorConfig>): Promise<ConnectionResult> {
    const validation = await this.validateConfiguration(context);
    if (!validation.valid) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: validation.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        checkedAt: new Date().toISOString(),
      };
    }

    const cfg = graphQlConnectorConfigSchema.parse(context.config);
    const started = performance.now();
    try {
      const headers = await this.buildHeaders(cfg, context);
      const res = await context.http.request(cfg.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: cfg.persistedQueryDocument,
          variables: { ...(cfg.variables ?? {}), [cfg.pageSizeVariableName]: 1 },
        }),
        ...(context.signal ? { signal: context.signal } : {}),
      });
      const parsed = JSON.parse(res.bodyText) as { data?: unknown; errors?: { message: string }[] };
      if (parsed.errors && parsed.errors.length > 0) {
        return {
          connected: false,
          status: 'degraded',
          latencyMs: Math.round(performance.now() - started),
          httpStatus: res.status,
          message: `GraphQL endpoint returned error: ${parsed.errors[0]?.message ?? 'unknown'}`,
          checkedAt: new Date().toISOString(),
        };
      }
      return {
        connected: true,
        status: 'healthy',
        latencyMs: Math.round(performance.now() - started),
        httpStatus: res.status,
        message: `GraphQL endpoint reachable (${res.status}).`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: Math.round(performance.now() - started),
        message: err instanceof Error ? err.message : 'GraphQL connection test failed.',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  async discoverSchema(context: ConnectorContext<GraphQlConnectorConfig>): Promise<SourceSchema> {
    const cfg = graphQlConnectorConfigSchema.parse(context.config);
    const sample: Record<string, unknown>[] = [];
    for await (const batch of this.fetchRecords(context)) {
      for (const rec of batch.records) {
        sample.push(rec.payload);
        if (sample.length >= 25) break;
      }
      if (sample.length >= 25) break;
    }
    return inferSchemaFromRecords(cfg.entityType, sample);
  }

  async *fetchRecords(
    context: ConnectorContext<GraphQlConnectorConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const cfg = graphQlConnectorConfigSchema.parse(context.config);
    const headers = await this.buildHeaders(cfg, context);

    let cursor: string | null = checkpoint?.cursor ?? null;
    let batchIndex = 0;

    while (batchIndex < cfg.maxPages) {
      const variables: Record<string, unknown> = {
        ...(cfg.variables ?? {}),
        [cfg.pageSizeVariableName]: cfg.pageSize,
      };
      if (cursor !== null) {
        variables[cfg.cursorVariableName] = cursor;
      }

      const res = await context.http.request(cfg.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: cfg.persistedQueryDocument, variables }),
        ...(context.signal ? { signal: context.signal } : {}),
      });

      let envelope: { data?: unknown; errors?: { message: string }[] };
      try {
        envelope = JSON.parse(res.bodyText) as { data?: unknown; errors?: { message: string }[] };
      } catch (err) {
        throw new ConnectorError('PARSE_ERROR', 'GraphQL response is not valid JSON.', {
          retryable: false,
          cause: err,
        });
      }

      if (envelope.errors && envelope.errors.length > 0) {
        throw new ConnectorError(
          'PARSE_ERROR',
          `GraphQL query failed: ${envelope.errors[0]?.message ?? 'unknown GraphQL error'}`,
          { retryable: false },
        );
      }

      const rawItems = getPath(envelope.data, cfg.recordsPath);
      const rows = Array.isArray(rawItems)
        ? rawItems
            .map((item) => {
              if (item && typeof item === 'object' && 'node' in (item as Record<string, unknown>)) {
                const node = (item as Record<string, unknown>)['node'];
                return node && typeof node === 'object' ? (node as Record<string, unknown>) : null;
              }
              return item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
            })
            .filter((r): r is Record<string, unknown> => r !== null)
        : [];

      const nextCursorRaw = cfg.cursorPath ? getPath(envelope.data, cfg.cursorPath) : undefined;
      const nextCursor = typeof nextCursorRaw === 'string' && nextCursorRaw.length > 0 ? nextCursorRaw : null;
      const hasNextRaw = cfg.hasNextPagePath ? getPath(envelope.data, cfg.hasNextPagePath) : undefined;
      const hasMore =
        typeof hasNextRaw === 'boolean'
          ? hasNextRaw && nextCursor !== null && nextCursor !== cursor
          : nextCursor !== null && nextCursor !== cursor && rows.length > 0;

      if (rows.length === 0) break;

      const records: SourceRecord[] = rows.map((payload, idx) => ({
        externalId: asIdString(payload[cfg.idField], `gql-${batchIndex}-${idx}`),
        entityType: cfg.entityType,
        sourceTimestamp:
          cfg.updatedAtField && typeof payload[cfg.updatedAtField] === 'string'
            ? (payload[cfg.updatedAtField] as string)
            : null,
        payload,
        isSynthetic: cfg.isSynthetic,
      }));

      const rawJson = JSON.stringify(rows);
      const checksumSha256 = computeSha256Hex(rawJson);
      const schemaHash = computeSchemaHash(inferSchemaFromRecords(cfg.entityType, rows).fields);

      yield {
        batchIndex,
        deliveryId: `gql-${context.connectorCode}-b${batchIndex}-${checksumSha256.slice(0, 16)}`,
        records,
        checksumSha256,
        byteSize: Buffer.byteLength(rawJson, 'utf8'),
        schemaHash,
        checkpoint: {
          cursor: nextCursor ?? cursor,
          lastPage: batchIndex + 1,
          lastSchemaHash: schemaHash,
          lastBatchChecksum: checksumSha256,
        },
        hasMore,
      };

      batchIndex += 1;
      if (!hasMore) break;
      cursor = nextCursor;
    }
  }

  private async buildHeaders(
    cfg: ParsedGraphQlConnectorConfig,
    context: ConnectorContext<GraphQlConnectorConfig>,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-correlation-id': context.correlationId,
    };
    if (cfg.authType === 'none' || !cfg.secretRef) return headers;
    const secret = await context.secrets.resolve(cfg.secretRef);
    if (!secret) {
      throw new ConnectorError('AUTH_FAILED', `Secret reference "${cfg.secretRef}" could not be resolved.`, {
        retryable: false,
      });
    }
    if (cfg.authType === 'api_key') headers[cfg.apiKeyHeader] = secret;
    else if (cfg.authType === 'bearer_token') headers['authorization'] = `Bearer ${secret}`;
    else if (cfg.authType === 'basic') {
      headers['authorization'] = `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`;
    } else {
      headers[cfg.customAuthHeader ?? cfg.apiKeyHeader] = secret;
    }
    return headers;
  }
}
