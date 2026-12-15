import { gzipSync } from 'node:zlib';

import {
  CanonicalDataRepository,
  CanonicalEntityType,
  ConnectorRepository,
  DataQualityRepository,
  DEMO_TENANTS,
  IntegrationEventStatus,
  SourceSystemRepository,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { TenantObjectStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import type { WorkerConfig } from '../src/config/worker-config';
import { ConnectSilverTransformService } from '../src/services/connect-silver-transform.service';
import { WorkerDatabaseService } from '../src/services/worker-database.service';

function createInMemoryStorage(): TenantObjectStorage {
  const store = new Map<string, Buffer>();
  const mock: Partial<TenantObjectStorage> = {
    bucket: 'm360-test-bronze',
    ensureBucket: () => Promise.resolve(),
    putBytes: (tenantId, category, relativeKey, payload) => {
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      const key = `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`;
      store.set(key, buf);
      return Promise.resolve({
        bucket: 'm360-test-bronze',
        key,
        sha256: 'c'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    getBytesByTenantKey: (tenantId, fullKey) => {
      if (!fullKey.startsWith(`tenants/${tenantId.toLowerCase()}/`)) {
        return Promise.reject(new Error('Cross-tenant storage read blocked'));
      }
      return Promise.resolve(store.get(fullKey) ?? null);
    },
    destroy: () => undefined,
  };
  return mock as TenantObjectStorage;
}

/**
 * Phase 3 Sprint 2 Worker Integration Suite:
 * Verifies the full Bronze → Schema Validation → Declarative Mapping → 8-Dimension Data Quality →
 * Canonical Silver Persistence pipeline inside forced-RLS tenant transactions, proving:
 * 1. Valid synthetic ServiceRequests (SAST → UTC) & linked WorkOrders upsert cleanly into Silver.
 * 2. Invalid coordinates (Null Island [0,0]) and inconsistent WorkOrder completion-before-start
 *    are quarantined into `TenantRejectedRecord` with full evidence (never silently discarded).
 * 3. `QualityReport.accuracyScore` stays strictly NULL when no authoritative accuracy reference exists.
 * 4. Delayed out-of-order updates do NOT overwrite newer CanonicalServiceRequest state (`outOfOrderIgnored = true`),
 *    while legitimate reopenings (closed → reopened at newer timestamp) DO apply (`isReopening = true`).
 * 5. Full cross-tenant isolation (`demo-b` sees zero `demo-a` Silver records or QualityReports).
 */
describe('Phase 3 Sprint 2 — Bronze-to-Silver Transform Worker Pipeline (integration)', () => {
  let db: PlatformTestDatabase | undefined;
  let workerDb: WorkerDatabaseService | undefined;
  let storage: TenantObjectStorage;
  let silverService: ConnectSilverTransformService;

  beforeAll(async () => {
    db = await startPlatformTestDatabase();
    process.env.TENANT_POOL_DATABASE_URL = db.tenantAppUrl;

    const cfg: WorkerConfig = {
      environment: 'local',
      logLevel: 'silent',
      concurrency: 2,
      metricsPort: 0,
      valkey: { host: '127.0.0.1', port: 6379, password: '' },
      database: {
        platformUrl: db.appUrl,
        poolMax: 4,
      },
      outbox: { pollIntervalMs: 0, batchSize: 50 },
      smtp: { enabled: false, host: '127.0.0.1', port: 1025, from: 'noreply@m360.invalid' },
      mfa: {
        baseUrl: 'https://municipaldata.treasury.gov.za/api',
        maxConcurrency: 2,
        userAgent: 'm360-test',
      },
      s3: {
        endpoint: 'http://127.0.0.1:8333',
        region: 'af-south-1',
        bucket: 'm360-test-bronze',
        bronzeBucket: 'm360-public-bronze',
        accessKeyId: 'test',
        secretAccessKey: 'test',
      },
    };

    workerDb = new WorkerDatabaseService(cfg);
    storage = createInMemoryStorage();
    silverService = new ConnectSilverTransformService(
      workerDb,
      storage,
      new PinoLogger({ pinoHttp: { level: 'silent' } }),
    );
  });

  afterAll(async () => {
    await workerDb?.onApplicationShutdown();
    await db?.stop();
  });

  it('transforms Bronze CRM & FSM batches into Silver Canonical records, quarantines DQ failures, and protects temporal ordering', async () => {
    const tenantA = DEMO_TENANTS[0].id;
    const tenantB = DEMO_TENANTS[1].id;
    const connectorRepo = new ConnectorRepository();
    const syncRepo = new SyncExecutionRepository();
    const canonicalRepo = new CanonicalDataRepository();
    const dqRepo = new DataQualityRepository();
    const ssRepo = new SourceSystemRepository();

    const { crmConnectorId, fsmConnectorId } = await workerDb!.runInActiveTenant(tenantA, async (tx) => {
      const crm = await connectorRepo.findByCode(tx, 'synth-crm-sync');
      const fsm = await connectorRepo.findByCode(tx, 'synth-fsm-sync');
      const systems = await ssRepo.list(tx, { first: 10 });
      expect(systems.items.length).toBeGreaterThanOrEqual(2);
      return { crmConnectorId: crm!.id, fsmConnectorId: fsm!.id };
    });

    // Helper to land a gzipped Bronze batch and run Bronze-to-Silver transform
    async function landAndTransform(
      connectorId: string,
      keySuffix: string,
      records: { externalId: string; payload: Record<string, unknown> }[],
    ) {
      const batchPayload = { records: records.map((r) => ({ ...r, isSynthetic: true })) };
      const receipt = await storage.putBytes(
        tenantA,
        'bronze',
        `connect/test/${keySuffix}.json.gz`,
        gzipSync(Buffer.from(JSON.stringify(batchPayload), 'utf8')),
        'application/gzip',
      );

      const execId = await workerDb!.runInActiveTenant(tenantA, async (tx) => {
        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId,
          triggerType: SyncTriggerType.manual,
          status: 'completed',
          idempotencyKey: `s2-test-${keySuffix}`,
          correlationId: `corr-${keySuffix}`,
          requestedBy: 'jest-silver',
          isSynthetic: true,
        });
        await syncRepo.recordIntegrationEventIdempotent(tx, {
          connectorId,
          syncExecutionId: execution.id,
          eventType: 'test.batch',
          externalDeliveryId: `del-${keySuffix}`,
          payloadSha256: 'd'.repeat(64),
          recordCount: records.length,
          byteSize: BigInt(receipt.bytes),
          bronzeStorageKey: receipt.key,
          processingStatus: IntegrationEventStatus.landed,
          isSynthetic: true,
        });
        await syncRepo.markCompleted(tx, execution.id, {
          status: 'completed',
          durationMs: 12,
          recordsReceived: records.length,
          recordsStored: records.length,
          recordsRejected: 0,
          batchesProcessed: 1,
          bytesReceived: BigInt(receipt.bytes),
          bronzeObjectKeys: [receipt.key],
          schemaHash: 'e'.repeat(64),
          schemaDriftDetected: false,
        });
        return execution.id;
      });

      return silverService.transformExecution({
        tenantId: tenantA,
        connectorId,
        syncExecutionId: execId,
        correlationId: `corr-${keySuffix}`,
      });
    }

    // 1. Batch 1 (CRM): 2 valid SRs + 1 invalid Null Island [0, 0] SR (quarantined) + 1 missing ticket_no (rejected)
    const crmRes = await landAndTransform(crmConnectorId, 'crm-batch-1', [
      {
        externalId: 'SR-NMA-001',
        payload: {
          ticket_no: 'SR-NMA-001',
          department: 'Water & Sanitation',
          service_category: 'Water Leak',
          priority: 'HIGH',
          source_status: 'CLOSED',
          created_on: '2026-12-10T08:00:00',
          updated_on: '2026-12-12T14:00:00',
          resolved_on: '2026-12-12T14:00:00',
          latitude: -33.9608,
          longitude: 25.6022,
          ward_code: 'WARD-01',
        },
      },
      {
        externalId: 'SR-NMA-002',
        payload: {
          ticket_no: 'SR-NMA-002',
          department: 'Electricity',
          service_category: 'Streetlight Outage',
          priority: 'MEDIUM',
          source_status: 'IN_PROG',
          created_on: '2026-12-11T10:00:00',
          updated_on: '2026-12-13T10:00:00',
          latitude: -33.95,
          longitude: 25.61,
        },
      },
      {
        externalId: 'SR-NMA-BAD-GEO',
        payload: {
          ticket_no: 'SR-NMA-BAD-GEO',
          service_category: 'Roads',
          source_status: 'OPEN',
          created_on: '2026-12-13T10:00:00',
          latitude: 0,
          longitude: 0,
        },
      },
      {
        externalId: 'SR-NMA-MISSING-ID',
        payload: {
          service_category: 'Roads',
          source_status: 'OPEN',
          created_on: '2026-12-13T10:00:00',
        },
      },
    ]);

    expect(crmRes.status).toBe('completed');
    expect(crmRes.canonicalUpserted).toBe(2);
    expect(crmRes.quarantinedCount).toBe(1);
    expect(crmRes.rejectedCount).toBe(1);
    // Strict §14 rule: accuracyScore MUST remain null without external accuracy authority
    expect(crmRes.accuracyScore).toBeNull();

    // 2. Batch 2 (CRM Temporal Guard): stale out-of-order update for SR-NMA-002 (ignored) + legitimate reopening for SR-NMA-001 (applied!)
    const temporalRes = await landAndTransform(crmConnectorId, 'crm-batch-2-temporal', [
      {
        externalId: 'SR-NMA-002',
        payload: {
          ticket_no: 'SR-NMA-002',
          service_category: 'Streetlight Outage',
          source_status: 'OPEN',
          created_on: '2026-12-11T10:00:00',
          updated_on: '2026-12-11T12:00:00', // OLDER than 2026-12-13T10:00:00!
          latitude: -33.95,
          longitude: 25.61,
        },
      },
      {
        externalId: 'SR-NMA-001',
        payload: {
          ticket_no: 'SR-NMA-001',
          service_category: 'Water Leak',
          source_status: 'REOPENED',
          created_on: '2026-12-10T08:00:00',
          updated_on: '2026-12-14T09:00:00', // NEWER than 2026-12-12T14:00:00!
          latitude: -33.9608,
          longitude: 25.6022,
        },
      },
    ]);
    expect(temporalRes.outOfOrderIgnored).toBe(1);
    expect(temporalRes.reopeningsApplied).toBe(1);

    // 3. Batch 3 (FSM WorkOrders): 1 valid linked WO + 1 inconsistent completion-before-start WO (quarantined)
    const fsmRes = await landAndTransform(fsmConnectorId, 'fsm-batch-1', [
      {
        externalId: 'WO-NMA-001',
        payload: {
          work_order_no: 'WO-NMA-001',
          ticket_no: 'SR-NMA-001',
          work_category: 'Pipe Repair',
          priority: 'HIGH',
          status: 'COMPLETED',
          started_on: '2026-12-14T10:00:00',
          completed_on: '2026-12-14T14:00:00',
          updated_on: '2026-12-14T14:00:00',
        },
      },
      {
        externalId: 'WO-NMA-BAD-TIME',
        payload: {
          work_order_no: 'WO-NMA-BAD-TIME',
          ticket_no: 'SR-NMA-002',
          work_category: 'Lamp Replacement',
          priority: 'MEDIUM',
          status: 'COMPLETED',
          started_on: '2026-12-14T15:00:00',
          completed_on: '2026-12-14T12:00:00', // Precedes started_on without approval!
          updated_on: '2026-12-14T15:00:00',
        },
      },
    ]);
    expect(fsmRes.canonicalUpserted).toBe(1);
    expect(fsmRes.quarantinedCount).toBe(1);

    // 4. Verify persisted Silver state, DQ Summary, and cross-tenant isolation
    await workerDb!.runInActiveTenant(tenantA, async (tx) => {
      const srs = await canonicalRepo.listServiceRequests(tx, { limit: 10 });
      const sr1 = srs.find((s) => s.externalReference === 'SR-NMA-001')!;
      const sr2 = srs.find((s) => s.externalReference === 'SR-NMA-002')!;
      expect(sr1.normalisedStatus).toBe('reopened');
      // Stale event did NOT overwrite SR-NMA-002 back to 'open'
      expect(sr2.normalisedStatus).toBe('in_progress');

      const wos = await canonicalRepo.listWorkOrders(tx, { limit: 10 });
      expect(wos).toHaveLength(1);
      expect(wos[0]!.serviceRequestId).toBe(sr1.id);

      const events = await canonicalRepo.listServiceEvents(tx, { limit: 20 });
      expect(events.some((e) => e.outOfOrderIgnored)).toBe(true);
      expect(events.some((e) => e.isReopening)).toBe(true);

      const summary = await dqRepo.getQualitySummary(tx, {});
      expect(summary.openRejectedRecords).toBe(3); // bad geo + missing id + bad wo time
      expect(summary.accuracyScore).toBeNull();
    });

    await workerDb!.runInActiveTenant(tenantB, async (tx) => {
      const srsB = await canonicalRepo.listServiceRequests(tx, { limit: 10 });
      const summaryB = await dqRepo.getQualitySummary(tx, {
        targetEntity: CanonicalEntityType.service_request,
      });
      expect(srsB).toHaveLength(0);
      expect(summaryB.totalReports).toBe(0);
    });
  });
});
