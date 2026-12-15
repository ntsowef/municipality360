import { Readable } from 'node:stream';

import { parse } from 'csv-parse';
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

export const csvFileConnectorConfigSchema = z.object({
  delimiter: z.string().min(1).max(3).default(','),
  quote: z.string().max(1).default('"'),
  hasHeader: z.boolean().default(true),
  trim: z.boolean().default(true),
  skipEmptyLines: z.boolean().default(true),
  batchSize: z.number().int().min(1).max(10_000).default(500),
  idField: z.string().min(1).max(120).default('id'),
  updatedAtField: z.string().max(120).optional(),
  entityType: z.string().min(1).max(120).default('csv_record'),
  content: z.string().optional(),
  isSynthetic: z.boolean().default(false),
});

export type CsvFileConnectorConfig = z.infer<typeof csvFileConnectorConfigSchema> & {
  streamFactory?: () => Readable;
};

/**
 * Streaming CSV connector built on `csv-parse` (0 transitive deps) yielding backpressure-safe
 * batches without loading multi-megabyte CSV files into memory at once.
 */
export class CsvFileConnector implements MunicipalConnector<CsvFileConnectorConfig> {
  readonly connectorType = 'csv_file' as const;
  readonly supportedFormats: readonly DataFormat[] = ['csv'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: false,
    supportsSchemaDiscovery: true,
    supportsPagination: false,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  validateConfiguration(context: ConnectorContext<CsvFileConnectorConfig>): Promise<ValidationResult> {
    const parsed = csvFileConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || '$', message: i.message })),
      });
    }
    return Promise.resolve({ valid: true, issues: [] });
  }

  async testConnection(context: ConnectorContext<CsvFileConnectorConfig>): Promise<ConnectionResult> {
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
      message: 'CSV streaming ingestion connector validated and ready.',
      checkedAt,
    };
  }

  async discoverSchema(context: ConnectorContext<CsvFileConnectorConfig>): Promise<SourceSchema> {
    const cfg = csvFileConnectorConfigSchema.parse(context.config);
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
    context: ConnectorContext<CsvFileConnectorConfig>,
    _checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const parsedCfg = csvFileConnectorConfigSchema.safeParse(context.config);
    if (!parsedCfg.success) {
      throw new ConnectorError(
        'CONFIG_INVALID',
        parsedCfg.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        { retryable: false },
      );
    }
    const cfg = parsedCfg.data;
    const streamFactory = context.config.streamFactory;
    const sourceStream = streamFactory
      ? streamFactory()
      : cfg.content !== undefined
        ? Readable.from([cfg.content])
        : null;

    if (!sourceStream) {
      return;
    }

    const parser = sourceStream.pipe(
      parse({
        columns: cfg.hasHeader,
        delimiter: cfg.delimiter,
        quote: cfg.quote || false,
        trim: cfg.trim,
        skip_empty_lines: cfg.skipEmptyLines,
        bom: true,
        relax_column_count: false,
      }),
    );

    let batchRows: Record<string, unknown>[] = [];
    let batchIndex = 0;

    try {
      for await (const rawRow of parser) {
        if (context.signal?.aborted) {
          throw new ConnectorError('TIMEOUT', 'CSV ingestion aborted.', { retryable: true });
        }
        const rowObj: Record<string, unknown> = Array.isArray(rawRow)
          ? Object.fromEntries(rawRow.map((v, idx) => [`col_${idx}`, v]))
          : (rawRow as Record<string, unknown>);
        batchRows.push(rowObj);

        if (batchRows.length >= cfg.batchSize) {
          yield this.buildBatch(context, cfg, batchRows, batchIndex, true);
          batchRows = [];
          batchIndex += 1;
        }
      }
    } catch (err) {
      if (err instanceof ConnectorError) throw err;
      throw new ConnectorError(
        'PARSE_ERROR',
        `CSV parsing failed: ${err instanceof Error ? err.message : String(err)}`,
        { retryable: false, cause: err },
      );
    }

    if (batchRows.length > 0) {
      yield this.buildBatch(context, cfg, batchRows, batchIndex, false);
    }
  }

  private buildBatch(
    context: ConnectorContext<CsvFileConnectorConfig>,
    cfg: z.infer<typeof csvFileConnectorConfigSchema>,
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
        typeof rawId === 'string' && rawId.trim().length > 0
          ? rawId.trim()
          : `${context.connectorCode}-csv-b${batchIndex}-r${idx}`;
      const rawTs = cfg.updatedAtField ? row[cfg.updatedAtField] : undefined;
      const sourceTimestamp = typeof rawTs === 'string' && rawTs.length > 0 ? rawTs : null;
      return {
        externalId,
        entityType: cfg.entityType,
        sourceTimestamp,
        payload: row,
        isSynthetic: cfg.isSynthetic || row['is_synthetic'] === true || row['is_synthetic'] === 'true',
      };
    });

    return {
      batchIndex,
      deliveryId: `csv-${context.connectorCode}-b${batchIndex}-${checksumSha256.slice(0, 16)}`,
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
      metadata: { format: 'csv', delimiter: cfg.delimiter },
    };
  }
}
