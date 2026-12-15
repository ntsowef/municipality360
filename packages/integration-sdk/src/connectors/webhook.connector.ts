import { z } from 'zod';

import { ConnectorError } from '../errors.js';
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
import { verifyWebhookRequest } from '../webhook.js';

export const webhookConnectorConfigSchema = z.object({
  secretRef: z.string().min(1).max(200),
  toleranceSeconds: z.number().int().min(30).max(3600).default(300),
  maxPayloadBytes: z.number().int().min(1024).max(10_485_760).default(2_097_152),
  entityType: z.string().min(1).max(120).default('webhook_event'),
  idField: z.string().min(1).max(120).default('id'),
  timestampField: z.string().max(120).optional(),
  recordsPath: z.string().max(200).optional(),
  allowedEventTypes: z.array(z.string().min(1).max(120)).optional(),
  isSynthetic: z.boolean().default(false),
});

export type WebhookConnectorConfig = z.infer<typeof webhookConnectorConfigSchema>;

export interface WebhookIngestHeaders {
  signature?: string | null;
  timestamp?: string | null;
  deliveryId?: string | null;
  eventType?: string | null;
}

export interface WebhookIngestResult {
  deliveryId: string;
  eventType: string;
  timestampSeconds: number;
  batch: SourceRecordBatch;
  schema: SourceSchema;
}

/**
 * Push-based webhook receiver connector enforcing HMAC-SHA256 verification over raw bytes,
 * timestamp replay protection, payload bounds, and deterministic Bronze batch creation.
 */
export class WebhookReceiverConnector implements MunicipalConnector<WebhookConnectorConfig> {
  readonly connectorType = 'webhook' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: false,
    supportsReplay: true,
    supportsPushWebhook: true,
    readOnly: true,
  };

  validateConfiguration(context: ConnectorContext<WebhookConnectorConfig>): Promise<ValidationResult> {
    const parsed = webhookConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || '$', message: i.message })),
      });
    }
    const issues: ValidationIssue[] = [];
    const refCheck = validateSecretReference(parsed.data.secretRef);
    if (!refCheck.valid) {
      issues.push({ path: 'secretRef', message: refCheck.reason ?? 'Invalid secretRef.' });
    }
    return Promise.resolve({ valid: issues.length === 0, issues });
  }

  async testConnection(context: ConnectorContext<WebhookConnectorConfig>): Promise<ConnectionResult> {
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

    const cfg = webhookConnectorConfigSchema.parse(context.config);
    const secret = await context.secrets.resolve(cfg.secretRef);
    if (!secret) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: `Webhook HMAC secret reference "${cfg.secretRef}" is not configured.`,
        checkedAt,
      };
    }
    return {
      connected: true,
      status: 'healthy',
      latencyMs: 1,
      message: `Webhook receiver ready (HMAC-SHA256 configured, tolerance ±${cfg.toleranceSeconds}s).`,
      checkedAt,
    };
  }

  discoverSchema(context: ConnectorContext<WebhookConnectorConfig>): Promise<SourceSchema> {
    const cfg = webhookConnectorConfigSchema.parse(context.config);
    return Promise.resolve(inferSchemaFromRecords(cfg.entityType, []));
  }

  fetchRecords(
    _context: ConnectorContext<WebhookConnectorConfig>,
    _checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    // Push-based connector: inbound deliveries arrive via ingestWebhookPayload().
    return {
      [Symbol.asyncIterator](): AsyncIterator<SourceRecordBatch> {
        return {
          next: () => Promise.resolve({ done: true as const, value: undefined }),
        };
      },
    };
  }

  async ingestWebhookPayload(
    context: ConnectorContext<WebhookConnectorConfig>,
    rawBody: Buffer | string,
    headers: WebhookIngestHeaders,
    nowMs?: number,
  ): Promise<WebhookIngestResult> {
    const cfg = webhookConnectorConfigSchema.parse(context.config);
    const bodyBuf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;

    if (bodyBuf.byteLength > cfg.maxPayloadBytes) {
      throw new ConnectorError(
        'PAYLOAD_TOO_LARGE',
        `Webhook payload (${bodyBuf.byteLength} bytes) exceeds limit of ${cfg.maxPayloadBytes} bytes.`,
        { retryable: false, httpStatus: 413 },
      );
    }

    const secret = await context.secrets.resolve(cfg.secretRef);
    if (!secret) {
      throw new ConnectorError(
        'AUTH_FAILED',
        `Webhook secret reference "${cfg.secretRef}" could not be resolved.`,
        { retryable: false, httpStatus: 500 },
      );
    }

    const verified = verifyWebhookRequest({
      secret,
      rawBody: bodyBuf,
      signatureHeader: headers.signature ?? null,
      timestampHeader: headers.timestamp ?? null,
      deliveryIdHeader: headers.deliveryId ?? null,
      toleranceSeconds: cfg.toleranceSeconds,
      ...(nowMs !== undefined ? { nowMs } : {}),
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyBuf.toString('utf8')) as unknown;
    } catch (err) {
      throw new ConnectorError('PARSE_ERROR', 'Webhook payload is not valid JSON.', {
        retryable: false,
        httpStatus: 400,
        cause: err,
      });
    }

    const eventType =
      headers.eventType?.trim() ||
      (parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>)['eventType'] === 'string'
        ? String((parsed as Record<string, unknown>)['eventType'])
        : cfg.entityType);

    if (
      cfg.allowedEventTypes &&
      cfg.allowedEventTypes.length > 0 &&
      !cfg.allowedEventTypes.includes(eventType)
    ) {
      throw new ConnectorError(
        'SCHEMA_INVALID',
        `Webhook eventType "${eventType}" is not in allowedEventTypes.`,
        { retryable: false, httpStatus: 400 },
      );
    }

    let rawRecords: Record<string, unknown>[];
    if (Array.isArray(parsed)) {
      rawRecords = parsed.filter(
        (r): r is Record<string, unknown> => r !== null && typeof r === 'object' && !Array.isArray(r),
      );
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const nested = cfg.recordsPath ? obj[cfg.recordsPath] : obj['records'];
      if (Array.isArray(nested)) {
        rawRecords = nested.filter(
          (r): r is Record<string, unknown> => r !== null && typeof r === 'object' && !Array.isArray(r),
        );
      } else {
        rawRecords = [obj];
      }
    } else {
      throw new ConnectorError('SCHEMA_INVALID', 'Webhook payload must be a JSON object or array.', {
        retryable: false,
        httpStatus: 400,
      });
    }

    const schema = inferSchemaFromRecords(cfg.entityType, rawRecords);
    const checksumSha256 = computeSha256Hex(bodyBuf);

    const records: SourceRecord[] = rawRecords.map((row, idx) => {
      const rawId = row[cfg.idField];
      const externalId =
        typeof rawId === 'string' || typeof rawId === 'number'
          ? String(rawId)
          : `${verified.deliveryId}-${idx}`;
      const rawTs = cfg.timestampField ? row[cfg.timestampField] : row['timestamp'];
      const sourceTimestamp = typeof rawTs === 'string' && rawTs.length > 0 ? rawTs : null;
      return {
        externalId,
        entityType: cfg.entityType,
        sourceTimestamp,
        payload: row,
        isSynthetic: cfg.isSynthetic || row['is_synthetic'] === true,
      };
    });

    return {
      deliveryId: verified.deliveryId,
      eventType,
      timestampSeconds: verified.timestampSeconds,
      schema,
      batch: {
        batchIndex: 0,
        deliveryId: verified.deliveryId,
        records,
        checksumSha256,
        byteSize: bodyBuf.byteLength,
        schemaHash: schema.schemaHash,
        hasMore: false,
        metadata: { eventType, timestampSeconds: verified.timestampSeconds },
      },
    };
  }
}
