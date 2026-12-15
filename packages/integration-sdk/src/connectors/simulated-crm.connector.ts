import { z } from 'zod';

import { ConnectorError } from '../errors.js';
import { computeSha256Hex, inferSchemaFromRecords } from '../resilience.js';
import { generateSyntheticMunicipalDataset, SA_METRO_CODES } from '../simulated/synthetic-municipal-data.js';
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

export const simulatedConnectorConfigSchema = z.object({
  metroCode: z.enum(SA_METRO_CODES).default('NMA'),
  seed: z.number().int().min(1).default(20261214),
  recordCount: z.number().int().min(15).max(10_000).default(40),
  batchSize: z.number().int().min(1).max(2_000).default(20),
  includeSchemaDrift: z.boolean().default(false),
  simulateOutage: z.boolean().default(false),
  baseTimestampIso: z.string().optional(),
});

export type SimulatedConnectorConfig = z.infer<typeof simulatedConnectorConfigSchema>;

/**
 * Deterministic simulated municipal CRM connector (SynthCRM) emitting synthetic Service Requests
 * with labelled anomalies (`is_synthetic = true`, zero real PII; AGENTS.md C7, C8, C12).
 */
export class SimulatedCrmConnector implements MunicipalConnector<SimulatedConnectorConfig> {
  readonly connectorType = 'simulated_crm' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: true,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  validateConfiguration(context: ConnectorContext<SimulatedConnectorConfig>): Promise<ValidationResult> {
    const parsed = simulatedConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || '$', message: i.message })),
      });
    }
    return Promise.resolve({ valid: true, issues: [] });
  }

  testConnection(context: ConnectorContext<SimulatedConnectorConfig>): Promise<ConnectionResult> {
    const checkedAt = new Date().toISOString();
    const parsed = simulatedConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: parsed.error.issues.map((i) => i.message).join('; '),
        checkedAt,
      });
    }
    if (parsed.data.simulateOutage) {
      return Promise.resolve({
        connected: false,
        status: 'failing',
        latencyMs: 12,
        httpStatus: 503,
        message: `Simulated CRM (${parsed.data.metroCode}) outage active (HTTP 503).`,
        checkedAt,
      });
    }
    return Promise.resolve({
      connected: true,
      status: 'healthy',
      latencyMs: 4,
      httpStatus: 200,
      message: `Simulated CRM (${parsed.data.metroCode}, synthetic dataset) reachable.`,
      checkedAt,
      details: { isSynthetic: true, metroCode: parsed.data.metroCode },
    });
  }

  discoverSchema(context: ConnectorContext<SimulatedConnectorConfig>): Promise<SourceSchema> {
    const cfg = simulatedConnectorConfigSchema.parse(context.config);
    const dataset = generateSyntheticMunicipalDataset({
      metroCode: cfg.metroCode,
      seed: cfg.seed,
      recordCount: Math.min(cfg.recordCount, 20),
      includeSchemaDrift: cfg.includeSchemaDrift,
      ...(cfg.baseTimestampIso ? { baseTimestampIso: cfg.baseTimestampIso } : {}),
    });
    return Promise.resolve(
      inferSchemaFromRecords(
        'service_request',
        dataset.crmRecords.map((r) => ({ ...r })),
      ),
    );
  }

  async *fetchRecords(
    context: ConnectorContext<SimulatedConnectorConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const cfg = simulatedConnectorConfigSchema.parse(context.config);
    if (cfg.simulateOutage) {
      throw new ConnectorError(
        'UPSTREAM_UNAVAILABLE',
        `Simulated CRM (${cfg.metroCode}) unavailable (configured outage mode).`,
        { retryable: true, httpStatus: 503 },
      );
    }

    const dataset = generateSyntheticMunicipalDataset({
      metroCode: cfg.metroCode,
      seed: cfg.seed,
      recordCount: cfg.recordCount,
      includeSchemaDrift: cfg.includeSchemaDrift,
      ...(cfg.baseTimestampIso ? { baseTimestampIso: cfg.baseTimestampIso } : {}),
    });

    const filtered = checkpoint?.watermarkTimestamp
      ? dataset.crmRecords.filter((r) => r.updated_on > (checkpoint.watermarkTimestamp ?? ''))
      : dataset.crmRecords;

    let batchIndex = 0;
    let latestWatermark = checkpoint?.watermarkTimestamp ?? null;

    for (let i = 0; i < filtered.length; i += cfg.batchSize) {
      const slice = filtered.slice(i, i + cfg.batchSize);
      const rawObjects: Record<string, unknown>[] = slice.map((r) => ({ ...r }));
      const schema = inferSchemaFromRecords('service_request', rawObjects);
      const serialised = JSON.stringify(rawObjects);
      const checksumSha256 = computeSha256Hex(serialised);

      const records: SourceRecord[] = slice.map((row, idx) => {
        if (!latestWatermark || row.updated_on > latestWatermark) {
          latestWatermark = row.updated_on;
        }
        return {
          externalId: row.ticket_no ?? `SYN-${cfg.metroCode}-CRM-MISSING-${i + idx}`,
          entityType: 'service_request',
          sourceTimestamp: row.updated_on,
          payload: { ...row },
          isSynthetic: true,
        };
      });

      const hasMore = i + cfg.batchSize < filtered.length;
      yield {
        batchIndex,
        deliveryId: `sim-crm-${cfg.metroCode}-${cfg.seed}-b${batchIndex}-${checksumSha256.slice(0, 12)}`,
        records,
        checksumSha256,
        byteSize: Buffer.byteLength(serialised, 'utf8'),
        schemaHash: schema.schemaHash,
        checkpoint: {
          watermarkTimestamp: latestWatermark,
          lastPage: batchIndex + 1,
          lastSchemaHash: schema.schemaHash,
          lastBatchChecksum: checksumSha256,
        },
        hasMore,
        metadata: {
          isSynthetic: true,
          metroCode: cfg.metroCode,
          groundTruthCount: dataset.groundTruth.length,
        },
      };
      batchIndex += 1;
    }
    await Promise.resolve();
  }
}
