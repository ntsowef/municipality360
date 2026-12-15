import { generateSyntheticRevenueDataset, REVENUE_METRO_CODES } from '@m360/revenue-engine';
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

export const simulatedRevenueConnectorConfigSchema = z.object({
  metroCode: z.enum(REVENUE_METRO_CODES).default('NMA'),
  accountCount: z.number().int().min(4).max(200).default(12),
  batchSize: z.number().int().min(1).max(500).default(25),
  includeInvalidSamples: z.boolean().default(false),
  simulateOutage: z.boolean().default(false),
});

export type SimulatedRevenueConnectorConfig = z.infer<typeof simulatedRevenueConnectorConfigSchema>;

/**
 * Deterministic simulated municipal Billing ERP connector (SynthBilling) emitting synthetic
 * Customer Accounts, Property References, and Historical Tariff Schedules (`is_synthetic = true`,
 * zero real PII; AGENTS.md C7, C8, C12).
 */
export class SimulatedBillingConnector implements MunicipalConnector<SimulatedRevenueConnectorConfig> {
  readonly connectorType = 'simulated_billing' as const;
  readonly supportedFormats: readonly DataFormat[] = ['json'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: true,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  validateConfiguration(
    context: ConnectorContext<SimulatedRevenueConnectorConfig>,
  ): Promise<ValidationResult> {
    const parsed = simulatedRevenueConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || '$', message: i.message })),
      });
    }
    return Promise.resolve({ valid: true, issues: [] });
  }

  testConnection(context: ConnectorContext<SimulatedRevenueConnectorConfig>): Promise<ConnectionResult> {
    const checkedAt = new Date().toISOString();
    const parsed = simulatedRevenueConnectorConfigSchema.safeParse(context.config);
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
        latencyMs: 9,
        httpStatus: 503,
        message: `Simulated Billing ERP (${parsed.data.metroCode}) outage active (HTTP 503).`,
        checkedAt,
      });
    }
    return Promise.resolve({
      connected: true,
      status: 'healthy',
      latencyMs: 3,
      httpStatus: 200,
      message: `Simulated Billing ERP (${parsed.data.metroCode}, synthetic dataset) reachable.`,
      checkedAt,
      details: { isSynthetic: true, metroCode: parsed.data.metroCode },
    });
  }

  discoverSchema(context: ConnectorContext<SimulatedRevenueConnectorConfig>): Promise<SourceSchema> {
    const cfg = simulatedRevenueConnectorConfigSchema.parse(context.config);
    const dataset = generateSyntheticRevenueDataset(cfg.metroCode, {
      accountCount: Math.min(cfg.accountCount, 12),
    });
    return Promise.resolve(
      inferSchemaFromRecords(
        'billing_account',
        dataset.accounts.map((a) => ({ ...a })),
      ),
    );
  }

  async *fetchRecords(
    context: ConnectorContext<SimulatedRevenueConnectorConfig>,
    _checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const cfg = simulatedRevenueConnectorConfigSchema.parse(context.config);
    if (cfg.simulateOutage) {
      throw new ConnectorError(
        'UPSTREAM_UNAVAILABLE',
        `Simulated Billing ERP (${cfg.metroCode}) unavailable (configured outage mode).`,
        { retryable: true, httpStatus: 503 },
      );
    }

    const dataset = generateSyntheticRevenueDataset(cfg.metroCode, {
      accountCount: cfg.accountCount,
      includeInvalidSamples: cfg.includeInvalidSamples,
    });

    const emitted: SourceRecord[] = [
      ...dataset.accounts.map((a) => ({
        externalId: a.accountNumber,
        entityType: 'billing_account',
        sourceTimestamp: `${a.effectiveFrom}T00:00:00Z`,
        payload: { ...a },
        isSynthetic: true,
      })),
      ...dataset.properties.map((p) => ({
        externalId: p.propertyKey,
        entityType: 'property_reference',
        sourceTimestamp: `${p.effectiveFrom}T00:00:00Z`,
        payload: { ...p },
        isSynthetic: true,
      })),
      ...dataset.tariffs.map((t) => ({
        externalId: `${t.code}@v${t.versionNumber}`,
        entityType: 'tariff',
        sourceTimestamp: `${t.effectiveFrom}T00:00:00Z`,
        payload: { ...t },
        isSynthetic: true,
      })),
    ];

    let batchIndex = 0;
    for (let i = 0; i < emitted.length; i += cfg.batchSize) {
      const slice = emitted.slice(i, i + cfg.batchSize);
      const rawObjects = slice.map((r) => r.payload);
      const schema = inferSchemaFromRecords('billing_account', rawObjects);
      const serialised = JSON.stringify(rawObjects);
      const checksumSha256 = computeSha256Hex(serialised);
      const hasMore = i + cfg.batchSize < emitted.length;

      yield {
        batchIndex,
        deliveryId: `sim-billing-${cfg.metroCode}-b${batchIndex}-${checksumSha256.slice(0, 12)}`,
        records: slice,
        checksumSha256,
        byteSize: Buffer.byteLength(serialised, 'utf8'),
        schemaHash: schema.schemaHash,
        checkpoint: {
          watermarkTimestamp: new Date().toISOString(),
          lastPage: batchIndex + 1,
          lastSchemaHash: schema.schemaHash,
          lastBatchChecksum: checksumSha256,
        },
        hasMore,
        metadata: {
          isSynthetic: true,
          metroCode: cfg.metroCode,
        },
      };
      batchIndex += 1;
    }
    await Promise.resolve();
  }
}
