import { generateSyntheticRevenueDataset } from '@m360/revenue-engine';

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
import {
  simulatedRevenueConnectorConfigSchema,
  type SimulatedRevenueConnectorConfig,
} from './simulated-billing.connector.js';

/**
 * Deterministic simulated municipal AMI / Utility Metering connector (SynthMetering) emitting
 * synthetic water and electricity meters (`is_synthetic = true`, zero real PII; AGENTS.md C7, C8, C12).
 */
export class SimulatedMeteringConnector implements MunicipalConnector<SimulatedRevenueConnectorConfig> {
  readonly connectorType = 'simulated_metering' as const;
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
        latencyMs: 11,
        httpStatus: 503,
        message: `Simulated Metering AMI (${parsed.data.metroCode}) outage active (HTTP 503).`,
        checkedAt,
      });
    }
    return Promise.resolve({
      connected: true,
      status: 'healthy',
      latencyMs: 4,
      httpStatus: 200,
      message: `Simulated Metering AMI (${parsed.data.metroCode}, synthetic dataset) reachable.`,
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
        'meter',
        dataset.meters.map((m) => ({ ...m })),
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
        `Simulated Metering AMI (${cfg.metroCode}) unavailable (configured outage mode).`,
        { retryable: true, httpStatus: 503 },
      );
    }

    const dataset = generateSyntheticRevenueDataset(cfg.metroCode, {
      accountCount: cfg.accountCount,
      includeInvalidSamples: cfg.includeInvalidSamples,
    });

    const emitted: SourceRecord[] = dataset.meters.map((m) => ({
      externalId: m.meterNumber,
      entityType: 'meter',
      sourceTimestamp: m.installedAt ?? '2025-07-01T00:00:00Z',
      payload: { ...m },
      isSynthetic: true,
    }));

    let batchIndex = 0;
    for (let i = 0; i < emitted.length; i += cfg.batchSize) {
      const slice = emitted.slice(i, i + cfg.batchSize);
      const rawObjects = slice.map((r) => r.payload);
      const schema = inferSchemaFromRecords('meter', rawObjects);
      const serialised = JSON.stringify(rawObjects);
      const checksumSha256 = computeSha256Hex(serialised);
      const hasMore = i + cfg.batchSize < emitted.length;

      yield {
        batchIndex,
        deliveryId: `sim-metering-${cfg.metroCode}-b${batchIndex}-${checksumSha256.slice(0, 12)}`,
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
