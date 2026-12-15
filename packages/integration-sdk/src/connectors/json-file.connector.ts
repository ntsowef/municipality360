import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

import { z } from 'zod';

import { ConnectorError } from '../errors.js';
import { computeSha256Hex, inferSchemaFromRecords } from '../resilience.js';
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
  ValidationResult,
} from '../types.js';

export const jsonFileConnectorConfigSchema = z.object({
  format: z.enum(['json', 'ndjson']).default('json'),
  recordsPath: z.string().max(200).optional(),
  batchSize: z.number().int().min(1).max(10_000).default(500),
  idField: z.string().min(1).max(120).default('id'),
  updatedAtField: z.string().max(120).optional(),
  entityType: z.string().min(1).max(120).default('json_record'),
  content: z.string().optional(),
  isSynthetic: z.boolean().default(false),
});

export type JsonFileConnectorConfig = z.infer<typeof jsonFileConnectorConfigSchema> & {
  streamFactory?: () => Readable;
};

function readDotPath(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * JSON and streaming NDJSON file connector yielding chunked, checksummed SourceRecordBatches.
 */
export class JsonFileConnector implements MunicipalConnector<JsonFileConnectorConfig> {
  readonly connectorType = 'json_file' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json', 'ndjson'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: false,
    supportsSchemaDiscovery: true,
    supportsPagination: false,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  validateConfiguration(context: ConnectorContext<JsonFileConnectorConfig>): Promise<ValidationResult> {
    const parsed = jsonFileConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || '$', message: i.message })),
      });
    }
    return Promise.resolve({ valid: true, issues: [] });
  }

  async testConnection(context: ConnectorContext<JsonFileConnectorConfig>): Promise<ConnectionResult> {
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
    return {
      connected: true,
      status: 'healthy',
      latencyMs: 1,
      message: 'JSON / NDJSON ingestion connector validated and ready.',
      checkedAt,
    };
  }

  async discoverSchema(context: ConnectorContext<JsonFileConnectorConfig>): Promise<SourceSchema> {
    const cfg = jsonFileConnectorConfigSchema.parse(context.config);
    const sampleRows: Record<string, unknown>[] = [];
    for await (const batch of this.fetchRecords(context)) {
      for (const rec of batch.records) {
        sampleRows.push(rec.payload);
        if (sampleRows.length >= 25) break;
      }
      if (sampleRows.length >= 25) break;
    }
    return inferSchemaFromRecords(cfg.entityType, sampleRows);
  }

  async *fetchRecords(
    context: ConnectorContext<JsonFileConnectorConfig>,
    _checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const parsedCfg = jsonFileConnectorConfigSchema.safeParse(context.config);
    if (!parsedCfg.success) {
      throw new ConnectorError(
        'CONFIG_INVALID',
        parsedCfg.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        { retryable: false },
      );
    }
    const cfg = parsedCfg.data;
    const streamFactory = context.config.streamFactory;

    if (cfg.format === 'ndjson') {
      const sourceStream = streamFactory
        ? streamFactory()
        : cfg.content !== undefined
          ? Readable.from([cfg.content])
          : null;
      if (!sourceStream) return;

      const rl = createInterface({ input: sourceStream, crlfDelay: Infinity });
      let batchRows: Record<string, unknown>[] = [];
      let batchIndex = 0;
      let lineNumber = 0;

      for await (const line of rl) {
        lineNumber += 1;
        const trimmed = line.trim();
        if (!trimmed) continue;
        let obj: unknown;
        try {
          obj = JSON.parse(trimmed) as unknown;
        } catch (err) {
          throw new ConnectorError('PARSE_ERROR', `Invalid NDJSON on line ${lineNumber}.`, {
            retryable: false,
            cause: err,
          });
        }
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          throw new ConnectorError('SCHEMA_INVALID', `Expected JSON object on NDJSON line ${lineNumber}.`, {
            retryable: false,
          });
        }
        batchRows.push(obj as Record<string, unknown>);
        if (batchRows.length >= cfg.batchSize) {
          yield this.buildBatch(context, cfg, batchRows, batchIndex, true);
          batchRows = [];
          batchIndex += 1;
        }
      }
      if (batchRows.length > 0) {
        yield this.buildBatch(context, cfg, batchRows, batchIndex, false);
      }
      return;
    }

    // Standard JSON document (array or object with recordsPath)
    let rawText = cfg.content;
    if (rawText === undefined && streamFactory) {
      const chunks: Buffer[] = [];
      for await (const chunk of streamFactory()) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      }
      rawText = Buffer.concat(chunks).toString('utf8');
    }
    if (!rawText || rawText.trim().length === 0) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch (err) {
      throw new ConnectorError('PARSE_ERROR', 'Invalid JSON file payload.', {
        retryable: false,
        cause: err,
      });
    }

    const candidate = Array.isArray(parsed)
      ? parsed
      : cfg.recordsPath
        ? readDotPath(parsed, cfg.recordsPath)
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : null;

    if (!Array.isArray(candidate)) {
      throw new ConnectorError(
        'SCHEMA_INVALID',
        `JSON payload does not resolve to an array${cfg.recordsPath ? ` at "${cfg.recordsPath}"` : ''}.`,
        { retryable: false },
      );
    }

    const allRows = candidate.filter(
      (item): item is Record<string, unknown> =>
        item !== null && typeof item === 'object' && !Array.isArray(item),
    );

    let batchIndex = 0;
    for (let i = 0; i < allRows.length; i += cfg.batchSize) {
      const slice = allRows.slice(i, i + cfg.batchSize);
      const hasMore = i + cfg.batchSize < allRows.length;
      yield this.buildBatch(context, cfg, slice, batchIndex, hasMore);
      batchIndex += 1;
    }
  }

  private buildBatch(
    context: ConnectorContext<JsonFileConnectorConfig>,
    cfg: z.infer<typeof jsonFileConnectorConfigSchema>,
    rows: Record<string, unknown>[],
    batchIndex: number,
    hasMore: boolean,
  ): SourceRecordBatch {
    const schema = inferSchemaFromRecords(cfg.entityType, rows);
    const serialised = JSON.stringify(rows);
    const checksumSha256 = computeSha256Hex(serialised);

    const records: SourceRecord[] = rows.map((row, idx) => {
      const rawId = row[cfg.idField];
      const externalId =
        typeof rawId === 'string' || typeof rawId === 'number'
          ? String(rawId)
          : `${context.connectorCode}-json-b${batchIndex}-r${idx}`;
      const rawTs = cfg.updatedAtField ? row[cfg.updatedAtField] : undefined;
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
      batchIndex,
      deliveryId: `json-${context.connectorCode}-b${batchIndex}-${checksumSha256.slice(0, 16)}`,
      records,
      checksumSha256,
      byteSize: Buffer.byteLength(serialised, 'utf8'),
      schemaHash: schema.schemaHash,
      checkpoint: {
        lastPage: batchIndex + 1,
        lastSchemaHash: schema.schemaHash,
        lastBatchChecksum: checksumSha256,
      },
      hasMore,
      metadata: { format: cfg.format },
    };
  }
}
