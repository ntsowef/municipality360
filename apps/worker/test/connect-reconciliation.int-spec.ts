import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  ConnectorRepository,
  DEMO_TENANTS,
  MatchCandidateStatus,
  ReconciliationClassification,
  ReconciliationRepository,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { generateSyntheticMunicipalDataset } from '@m360/integration-sdk';
import { evaluateReconciliationAccuracy } from '@m360/reconciliation';
import type { TenantObjectStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import type { WorkerConfig } from '../src/config/worker-config';
import { ConnectReconciliationService } from '../src/services/connect-reconciliation.service';
import { ConnectSilverTransformService } from '../src/services/connect-silver-transform.service';
import { ConnectSyncService } from '../src/services/connect-sync.service';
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
        sha256: 'd'.repeat(64),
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
 * Phase 3 Sprint 3 Worker Integration Suite:
 * Exercises the FULL operational assurance pipeline against real PostGIS (53 forced-RLS tables):
 * SynthCRM & SynthFSM Bronze sync → Bronze-to-Silver mapping/DQ/Canonical persistence →
 * PostgreSQL temporary staging table SQL extraction → Reconciliation Engine execution →
 * Gold ReconciliationResult / ReconciliationEvidence / MatchCandidate persistence:
 * 1. Proves incomplete destination sync triggers `insufficient_data` (never false-positive `unmatched`).
 * 2. Proves completed sync achieves >= 95% Precision & >= 95% Recall on labelled synthetic ground truth
 *    (detecting missing WOs, duplicate WOs, stale WOs, status mismatches while classifying legitimate
 *    1:N work orders as `matched` and repeat citizen complaints as non-auto-merge `repeat_complaint` candidates).
 * 3. Proves authorised human review updates candidate + result classification + run counters atomically.
 * 4. Proves strict cross-tenant isolation (`demo-b` sees zero `demo-a` reconciliation artifacts).
 */
describe('Phase 3 Sprint 3 — Reconciliation Engine Worker Pipeline (integration)', () => {
  let db: PlatformTestDatabase | undefined;
  let workerDb: WorkerDatabaseService | undefined;
  let storage: TenantObjectStorage;
  let syncService: ConnectSyncService;
  let silverService: ConnectSilverTransformService;
  let reconService: ConnectReconciliationService;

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
    const logger = new PinoLogger({ pinoHttp: { level: 'silent' } });
    syncService = new ConnectSyncService(workerDb, storage, logger);
    silverService = new ConnectSilverTransformService(workerDb, storage, logger);
    reconService = new ConnectReconciliationService(workerDb, logger);
  });

  afterAll(async () => {
    await workerDb?.onApplicationShutdown();
    await db?.stop();
  });

  it('reconciles SynthCRM <-> SynthFSM with >=95% precision/recall, completeness gating, candidate review, and tenant isolation', async () => {
    const tenantA = DEMO_TENANTS[0]; // demo-a (NMA synthetic)
    const tenantB = DEMO_TENANTS[1]; // demo-b (EKU synthetic)
    const connectorRepo = new ConnectorRepository();
    const syncRepo = new SyncExecutionRepository();
    const reconRepo = new ReconciliationRepository();
    const auditRepo = new AuditRepository();

    // 1. Run SynthCRM and SynthFSM connectors -> Bronze -> Silver inside demo-a
    const connectors = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const crm = await connectorRepo.findByCode(tx, 'synth-crm-sync');
      const fsm = await connectorRepo.findByCode(tx, 'synth-fsm-sync');
      const def = await reconRepo.findDefinitionByCode(tx, 'synth-crm-fsm-service-delivery');
      return { crm: crm!, fsm: fsm!, def: def! };
    });

    const { execution: crmExec } = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
      syncRepo.createOrReturnIdempotent(tx, {
        connectorId: connectors.crm.id,
        triggerType: SyncTriggerType.manual,
        idempotencyKey: `s3-int-crm-${randomUUID()}`,
        correlationId: 's3-int-corr',
        requestedBy: 's3-int-test',
        isSynthetic: true,
      }),
    );
    await syncService.executeSync({
      tenantId: tenantA.id,
      connectorId: connectors.crm.id,
      executionId: crmExec.id,
      syncMode: 'full',
      correlationId: 's3-int-corr',
    });
    await silverService.transformExecution({
      tenantId: tenantA.id,
      connectorId: connectors.crm.id,
      syncExecutionId: crmExec.id,
      correlationId: 's3-int-corr',
    });

    // 2. BEFORE SynthFSM completes sync, run reconciliation -> MUST classify missing records as `insufficient_data`, NOT `unmatched`!
    const ruleVersionId = connectors.def.matchingRules[0]!.versions[0]!.id;
    const windowStartAt = new Date('2026-11-01T00:00:00.000Z');
    const windowEndAt = new Date('2026-12-03T00:00:00.000Z');
    const evalClock = new Date('2026-12-02T12:00:00.000Z');

    const incompleteRun = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
      reconRepo.createRunIdempotent(tx, {
        reconciliationDefinitionId: connectors.def.id,
        matchingRuleVersionId: ruleVersionId,
        idempotencyKey: `s3-int-incomplete-${randomUUID()}`,
        windowStartAt,
        windowEndAt,
        triggeredBy: 's3-int-test',
        isSynthetic: true,
      }),
    );

    const incompleteOutcome = await reconService.executeRun({
      tenantId: tenantA.id,
      reconciliationDefinitionId: connectors.def.id,
      reconciliationRunId: incompleteRun.run.id,
      correlationId: 's3-int-corr-inc',
      evaluationTime: evalClock,
    });
    expect(incompleteOutcome.destinationSyncComplete).toBe(false);
    expect(incompleteOutcome.engineOutput.summary.unmatchedCount).toBe(0);
    expect(incompleteOutcome.engineOutput.summary.insufficientDataCount).toBeGreaterThan(0);

    // 3. Now complete SynthFSM sync -> Silver
    const { execution: fsmExec } = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
      syncRepo.createOrReturnIdempotent(tx, {
        connectorId: connectors.fsm.id,
        triggerType: SyncTriggerType.manual,
        idempotencyKey: `s3-int-fsm-${randomUUID()}`,
        correlationId: 's3-int-corr',
        requestedBy: 's3-int-test',
        isSynthetic: true,
      }),
    );
    await syncService.executeSync({
      tenantId: tenantA.id,
      connectorId: connectors.fsm.id,
      executionId: fsmExec.id,
      syncMode: 'full',
      correlationId: 's3-int-corr',
    });
    await silverService.transformExecution({
      tenantId: tenantA.id,
      connectorId: connectors.fsm.id,
      syncExecutionId: fsmExec.id,
      correlationId: 's3-int-corr',
    });

    // 4. Execute full reconciliation run via PostgreSQL temp staging table
    const fullRun = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
      reconRepo.createRunIdempotent(tx, {
        reconciliationDefinitionId: connectors.def.id,
        matchingRuleVersionId: ruleVersionId,
        idempotencyKey: `s3-int-full-${randomUUID()}`,
        windowStartAt,
        windowEndAt,
        triggeredBy: 's3-int-test',
        isSynthetic: true,
      }),
    );

    const fullOutcome = await reconService.executeRun({
      tenantId: tenantA.id,
      reconciliationDefinitionId: connectors.def.id,
      reconciliationRunId: fullRun.run.id,
      correlationId: 's3-int-corr-full',
      evaluationTime: evalClock,
    });

    expect(fullOutcome.destinationSyncComplete).toBe(true);
    expect(fullOutcome.sourceRecordCount).toBeGreaterThanOrEqual(35);
    expect(fullOutcome.destinationRecordCount).toBeGreaterThanOrEqual(35);
    expect(fullOutcome.engineOutput.summary.matchedCount).toBeGreaterThan(20);
    expect(fullOutcome.engineOutput.summary.unmatchedCount).toBeGreaterThanOrEqual(1);
    expect(fullOutcome.engineOutput.summary.potentialDuplicateCount).toBeGreaterThanOrEqual(1);
    expect(fullOutcome.engineOutput.summary.staleCount).toBeGreaterThanOrEqual(1);
    expect(fullOutcome.engineOutput.summary.statusMismatchCount).toBeGreaterThanOrEqual(1);
    expect(fullOutcome.candidatesInserted).toBeGreaterThanOrEqual(2); // duplicate + repeat_complaint

    // 5. Measure Precision & Recall against synthetic ground-truth anomaly labels (target >= 95%)
    const expectedDataset = generateSyntheticMunicipalDataset({
      metroCode: tenantA.demarcationCode,
      seed: 20261214,
      recordCount: 40,
    });
    const accuracy = evaluateReconciliationAccuracy(
      fullOutcome.engineOutput.results,
      expectedDataset.groundTruth,
    );
    expect(Number(accuracy.precisionPct)).toBeGreaterThanOrEqual(95);
    expect(Number(accuracy.recallPct)).toBeGreaterThanOrEqual(95);
    expect(accuracy.meets95Target).toBe(true);

    // 6. Authorised review of a potential_duplicate candidate + audit chain check
    const reviewed = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const cands = await reconRepo.listCandidates(tx, {
        reconciliationRunId: fullRun.run.id,
        status: MatchCandidateStatus.pending_review,
        limit: 20,
      });
      const dupCand = cands.items.find((c) => c.candidateType === 'potential_duplicate');
      expect(dupCand).toBeDefined();

      const updated = await reconRepo.reviewCandidate(tx, {
        candidateId: dupCand!.id,
        decision: MatchCandidateStatus.confirmed_duplicate,
        reviewedBy: 's3-int-reviewer',
        reviewNote: 'Verified duplicate dispatch against FSM log.',
      });
      const updatedRun = await reconRepo.findRunById(tx, fullRun.run.id);
      const chain = await auditRepo.verifyChain(tx);
      return { updated, updatedRun, chain };
    });

    expect(reviewed.updated?.status).toBe(MatchCandidateStatus.confirmed_duplicate);
    expect(reviewed.updated?.reconciliationResult.classification).toBe(
      ReconciliationClassification.confirmed_duplicate,
    );
    expect(reviewed.updatedRun?.confirmedDuplicateCount).toBeGreaterThanOrEqual(1);
    expect(reviewed.chain.valid).toBe(true);

    // 7. Cross-tenant isolation: demo-b sees ZERO demo-a runs, results, or candidates
    const tenantBView = await workerDb!.runInActiveTenant(tenantB.id, async (tx) => {
      const [runsB, resultsB, candsB] = await Promise.all([
        reconRepo.listRuns(tx, { limit: 50 }),
        reconRepo.listResults(tx, { reconciliationRunId: fullRun.run.id, limit: 50 }),
        reconRepo.listCandidates(tx, { reconciliationRunId: fullRun.run.id, limit: 50 }),
      ]);
      return { runsB, resultsB, candsB };
    });

    expect(tenantBView.runsB.items).toHaveLength(0);
    expect(tenantBView.resultsB.items).toHaveLength(0);
    expect(tenantBView.candsB.items).toHaveLength(0);
  });
});
