import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  ConnectorRepository,
  DEMO_TENANTS,
  ExceptionRepository,
  ReconciliationRepository,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { TenantObjectStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import type { WorkerConfig } from '../src/config/worker-config';
import { ConnectReconciliationService } from '../src/services/connect-reconciliation.service';
import { ConnectRulesEvaluationService } from '../src/services/connect-rules-evaluation.service';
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
        sha256: 'f'.repeat(64),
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
 * Phase 3 Sprint 4 Worker Integration Suite:
 * Exercises the FULL operational assurance lifecycle against real PostGIS (64 forced-RLS tables):
 * Bronze Sync → Silver Canonical + Quarantine → PostgreSQL-staged Reconciliation →
 * Declarative Business Rules Evaluation (`M360-R001`..`M360-R012`) → Exception Generation:
 * 1. Generates operational exceptions for detected duplicates, missing WOs, stale WOs, status mismatches,
 *    missing completion evidence, and quarantined records.
 * 2. Proves ZERO duplicate exceptions during job replay (re-running identical evaluation produces
 *    `exceptionsCreated === 0`, `exceptionsDeduplicated === initialCreated`, and increments `recurrenceCount`).
 * 3. Proves suppression window blocks immediate recreation after false-positive/closure.
 * 4. Proves strict cross-tenant isolation (`demo-b` sees zero `demo-a` exceptions).
 */
describe('Phase 3 Sprint 4 — Business Rules Evaluation & Exception Deduplication Worker (integration)', () => {
  let db: PlatformTestDatabase | undefined;
  let workerDb: WorkerDatabaseService | undefined;
  let storage: TenantObjectStorage;
  let syncService: ConnectSyncService;
  let silverService: ConnectSilverTransformService;
  let reconService: ConnectReconciliationService;
  let rulesEvalService: ConnectRulesEvaluationService;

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
    rulesEvalService = new ConnectRulesEvaluationService(workerDb, logger);
  });

  afterAll(async () => {
    await workerDb?.onApplicationShutdown();
    await db?.stop();
  });

  it('evaluates M360-R001..R012, guarantees zero duplicate exceptions on replay, enforces suppression, and isolates tenants', async () => {
    const tenantA = DEMO_TENANTS[0];
    const tenantB = DEMO_TENANTS[1];
    const connectorRepo = new ConnectorRepository();
    const syncRepo = new SyncExecutionRepository();
    const reconRepo = new ReconciliationRepository();
    const excRepo = new ExceptionRepository();
    const auditRepo = new AuditRepository();

    // 1. Ingest SynthCRM & SynthFSM -> Silver -> Reconcile
    const setup = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const crm = await connectorRepo.findByCode(tx, 'synth-crm-sync');
      const fsm = await connectorRepo.findByCode(tx, 'synth-fsm-sync');
      const def = await reconRepo.findDefinitionByCode(tx, 'synth-crm-fsm-service-delivery');
      return { crm: crm!, fsm: fsm!, def: def! };
    });

    for (const conn of [setup.crm, setup.fsm]) {
      const { execution } = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
        syncRepo.createOrReturnIdempotent(tx, {
          connectorId: conn.id,
          triggerType: SyncTriggerType.manual,
          idempotencyKey: `s4-int-${conn.code}-${randomUUID()}`,
          correlationId: 's4-int-corr',
          requestedBy: 's4-int-test',
          isSynthetic: true,
        }),
      );
      await syncService.executeSync({
        tenantId: tenantA.id,
        connectorId: conn.id,
        executionId: execution.id,
        syncMode: 'full',
        correlationId: 's4-int-corr',
      });
      await silverService.transformExecution({
        tenantId: tenantA.id,
        connectorId: conn.id,
        syncExecutionId: execution.id,
        correlationId: 's4-int-corr',
      });
    }

    const ruleVerId = setup.def.matchingRules[0]!.versions[0]!.id;
    const evalClock = new Date('2026-12-02T12:00:00.000Z');
    const { run } = await workerDb!.runInActiveTenant(tenantA.id, (tx) =>
      reconRepo.createRunIdempotent(tx, {
        reconciliationDefinitionId: setup.def.id,
        matchingRuleVersionId: ruleVerId,
        idempotencyKey: `s4-int-recon-${randomUUID()}`,
        windowStartAt: new Date('2026-11-01T00:00:00.000Z'),
        windowEndAt: new Date('2026-12-03T00:00:00.000Z'),
        triggeredBy: 's4-int-test',
        isSynthetic: true,
      }),
    );

    await reconService.executeRun({
      tenantId: tenantA.id,
      reconciliationDefinitionId: setup.def.id,
      reconciliationRunId: run.id,
      correlationId: 's4-int-corr',
      evaluationTime: evalClock,
    });

    // 2. First evaluation pass of all 12 active rules
    const pass1 = await rulesEvalService.evaluateActiveRules({
      tenantId: tenantA.id,
      correlationId: 's4-int-eval-1',
      idempotencyPrefix: `pass1-${randomUUID()}`,
      reconciliationRunId: run.id,
      triggeredBy: 's4-int-test',
      evaluationTime: evalClock,
    });

    expect(pass1.rulesEvaluated).toBe(12);
    expect(pass1.exceptionsCreated).toBeGreaterThanOrEqual(8);
    expect(pass1.exceptionsDeduplicated).toBe(0);

    // 3. Replay pass — MUST produce ZERO new exceptions (Phase 3 §31)
    const pass2 = await rulesEvalService.evaluateActiveRules({
      tenantId: tenantA.id,
      correlationId: 's4-int-eval-2',
      idempotencyPrefix: `pass2-${randomUUID()}`,
      reconciliationRunId: run.id,
      triggeredBy: 's4-int-replay',
      evaluationTime: new Date(evalClock.getTime() + 60_000),
    });

    expect(pass2.exceptionsCreated).toBe(0);
    expect(pass2.exceptionsDeduplicated).toBe(pass1.exceptionsCreated);

    // 4. Close one exception as false_positive, then re-run within suppression window -> suppressed!
    const afterClose = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const list = await excRepo.listExceptions(tx, { limit: 50 });
      expect(list.items.length).toBe(pass1.exceptionsCreated);
      const firstExc = list.items[0]!;
      expect(firstExc.recurrenceCount).toBe(2);

      await excRepo.classifyFalsePositiveOrDismiss(tx, {
        exceptionId: firstExc.id,
        classifiedBy: 's4-int-reviewer',
        targetStatus: 'false_positive',
        reason: 'Confirmed false positive to test suppression window.',
        now: new Date(evalClock.getTime() + 90_000),
      });
      const chain = await auditRepo.verifyChain(tx);
      return { totalBefore: list.items.length, auditValid: chain.valid };
    });
    expect(afterClose.auditValid).toBe(true);

    const pass3 = await rulesEvalService.evaluateActiveRules({
      tenantId: tenantA.id,
      correlationId: 's4-int-eval-3',
      idempotencyPrefix: `pass3-${randomUUID()}`,
      reconciliationRunId: run.id,
      triggeredBy: 's4-int-suppression',
      evaluationTime: new Date(evalClock.getTime() + 120_000),
    });
    expect(pass3.exceptionsCreated).toBe(0);
    expect(pass3.exceptionsSuppressed).toBeGreaterThanOrEqual(1);

    // 5. Cross-tenant isolation: demo-b sees ZERO demo-a exceptions
    const tenantBExceptions = await workerDb!.runInActiveTenant(tenantB.id, (tx) =>
      excRepo.listExceptions(tx, { limit: 50 }),
    );
    expect(tenantBExceptions.items).toHaveLength(0);
  });
});
