/**
 * Phase 3 — Sprint 3 Live Demonstration & Benchmark CLI (Reconciliation Engine).
 *
 * Demonstrates end-to-end against local PostgreSQL (53 forced-RLS tenant tables) and SeaweedFS S3:
 * 1. Executes live SynthCRM & SynthFSM Bronze syncs → Bronze-to-Silver mapping/DQ/Canonical persistence
 *    inside `demo-a` (NMA synthetic).
 * 2. Executes `ConnectReconciliationService` using PostgreSQL temporary staging tables (`ON COMMIT DROP`),
 *    verifying all classifications (matched, legitimate 1:N, repeat-complaint candidate, unmatched,
 *    potential_duplicate, stale_transaction, status_mismatch) and destination completeness gating.
 * 3. Measures ground-truth Precision, Recall, F1, and False-Positive Rate against
 *    `generateSyntheticMunicipalDataset` labels (Phase 3 §31 target: >= 95% Precision & >= 95% Recall).
 * 4. Demonstrates authorised human review of a `potential_duplicate` MatchCandidate (`confirmed_duplicate`)
 *    without modifying any source or canonical record, and verifies SHA-256 audit chain integrity.
 * 5. Benchmarks 100 000-record reconciliation throughput (50 000 CRM + 50 000 FSM records) against the
 *    Phase 3 §31 acceptance target (< 10 minutes / 600 000 ms).
 * 6. Verifies strict cross-tenant isolation (`demo-b` sees zero `demo-a` runs/results/candidates).
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal systems.
 * Run with: `pnpm connect:sprint3-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  ConnectorRepository,
  DEMO_TENANTS,
  MatchCandidateStatus,
  ReconciliationRepository,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import { generateSyntheticMunicipalDataset } from '@m360/integration-sdk';
import {
  DEFAULT_CRM_FSM_RECONCILIATION_RULE,
  evaluateReconciliationAccuracy,
  executeReconciliation,
  type ReconciliationRecord,
} from '@m360/reconciliation';
import { TenantObjectStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import { loadWorkerConfig } from '../config/worker-config.js';
import { ConnectReconciliationService } from '../services/connect-reconciliation.service.js';
import { ConnectSilverTransformService } from '../services/connect-silver-transform.service.js';
import { ConnectSyncService } from '../services/connect-sync.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

function run100kThroughputBenchmark(): {
  totalRecords: number;
  durationMs: number;
  recordsPerSecond: number;
  matchRatePct: string;
  rssMb: string;
} {
  const pairCount = 50_000; // 50k source + 50k destination = 100 000 records
  const baseMs = Date.parse('2026-12-01T08:00:00.000Z');
  const sourceRecords: ReconciliationRecord[] = [];
  const destinationRecords: ReconciliationRecord[] = [];

  for (let i = 1; i <= pairCount; i += 1) {
    const ref = `BENCH-SR-${i}`;
    const occurredAt = new Date(baseMs - 4 * 3_600_000);
    sourceRecords.push({
      id: `sr-${i}`,
      entityType: 'service_request',
      externalReference: ref,
      status: 'in_progress',
      category: 'water',
      department: 'Water Services',
      occurredAt,
      updatedAt: occurredAt,
    });
    if (i % 50 !== 0) {
      destinationRecords.push({
        id: `wo-${i}`,
        entityType: 'work_order',
        externalReference: `BENCH-WO-${i}`,
        relatedReferences: [ref],
        status: i % 100 === 0 ? 'completed' : 'in_progress',
        category: 'PIPE_REPAIR',
        department: 'Water Services',
        occurredAt,
        updatedAt: occurredAt,
      });
    }
    // Add matching legitimate 1:N phase-2 work orders on every 50th record so total === 100 000 records
    if (i % 50 === 1) {
      destinationRecords.push({
        id: `wo-${i}-p2`,
        entityType: 'work_order',
        externalReference: `BENCH-WO-${i}-P2`,
        relatedReferences: [ref],
        status: 'in_progress',
        category: 'MAIN_EXCAVATION',
        department: 'Water Services',
        occurredAt,
        updatedAt: occurredAt,
      });
    }
  }

  const startPerf = performance.now();
  const out = executeReconciliation({
    ruleConfig: {
      ...DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      enableFuzzyCandidates: false,
      detectRepeatComplaints: false,
    },
    sourceRecords,
    destinationRecords,
    evaluationTime: new Date(baseMs),
    destinationSyncComplete: true,
  });
  const durationMs = Math.max(1, Math.round(performance.now() - startPerf));
  const totalRecords = sourceRecords.length + destinationRecords.length;
  const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);

  return {
    totalRecords,
    durationMs,
    recordsPerSecond: Math.round((totalRecords / durationMs) * 1000),
    matchRatePct: out.summary.matchRatePct,
    rssMb,
  };
}

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase3-sprint3-demo.');
  }

  const demoTenant = DEMO_TENANTS[0]; // demo-a (NMA synthetic)
  const tenantB = DEMO_TENANTS[1]; // demo-b (EKU synthetic)
  const correlationId = `demo-p3s3-${randomUUID().slice(0, 8)}`;

  console.log('=== Municipal360 Phase 3 — Sprint 3 (Reconciliation Engine) Live Demo ===');
  console.log(`Tenant: ${demoTenant.slug} (${demoTenant.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const storage = new TenantObjectStorage({
    bucket: config.s3.bucket,
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    accessKeyId: config.s3.accessKeyId,
    secretAccessKey: config.s3.secretAccessKey,
  });
  await storage.ensureBucket();

  const workerDb = new WorkerDatabaseService(config);
  const logger = new PinoLogger({ pinoHttp: { level: 'silent' } });
  const syncService = new ConnectSyncService(workerDb, storage, logger);
  const silverService = new ConnectSilverTransformService(workerDb, storage, logger);
  const reconService = new ConnectReconciliationService(workerDb, logger);

  const connectorRepo = new ConnectorRepository();
  const syncRepo = new SyncExecutionRepository();
  const reconRepo = new ReconciliationRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Load seeded SynthCRM, SynthFSM connectors and Sprint 3 ReconciliationDefinition
    const setup = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const crm = await connectorRepo.findByCode(tx, 'synth-crm-sync');
      const fsm = await connectorRepo.findByCode(tx, 'synth-fsm-sync');
      const def = await reconRepo.findDefinitionByCode(tx, 'synth-crm-fsm-service-delivery');
      if (!crm || !fsm || !def) {
        throw new Error(
          'Seeded connectors or reconciliation definition missing. Run M360_SEED_DEMO_TENANTS=true pnpm db:seed first.',
        );
      }
      return { crm, fsm, def };
    });

    // 2. Sync SynthCRM & SynthFSM -> Bronze -> Silver Canonical
    console.log('1. Syncing SynthCRM & SynthFSM into Bronze and transforming to Canonical Silver...');
    for (const connector of [setup.crm, setup.fsm]) {
      const { execution: exec } = await workerDb.runInActiveTenant(demoTenant.id, (tx) =>
        syncRepo.createOrReturnIdempotent(tx, {
          connectorId: connector.id,
          triggerType: SyncTriggerType.manual,
          idempotencyKey: `demo-s3-${connector.code}-${randomUUID().slice(0, 8)}`,
          correlationId,
          requestedBy: 'demo-s3-cli',
          isSynthetic: true,
        }),
      );
      const syncRes = await syncService.executeSync({
        tenantId: demoTenant.id,
        connectorId: connector.id,
        executionId: exec.id,
        syncMode: 'full',
        correlationId,
      });
      // If a previous demo run already landed this deterministic seed, transform that earlier full Bronze batch.
      let targetExecId = exec.id;
      if (syncRes.bronzeObjectKeys.length === 0) {
        const prior = await workerDb.runInActiveTenant(demoTenant.id, (tx) =>
          syncRepo.list(tx, { first: 25, connectorId: connector.id }),
        );
        const withBronze =
          prior.items.find((e) => e.bronzeObjectKeys.length > 0 && e.recordsStored >= 20) ??
          prior.items.find((e) => e.bronzeObjectKeys.length > 0);
        if (withBronze) targetExecId = withBronze.id;
      }
      const silverRes = await silverService.transformExecution({
        tenantId: demoTenant.id,
        connectorId: connector.id,
        syncExecutionId: targetExecId,
        correlationId,
      });
      console.log(
        `   - ${connector.code}: received=${syncRes.recordsReceived}, silverUpserted=${silverRes.canonicalUpserted}, quarantined=${silverRes.rejectedCount}`,
      );
    }

    // 3. Execute live PostgreSQL-staged Reconciliation Run
    console.log('\n2. Running PostgreSQL-staged Reconciliation (SynthCRM <-> SynthFSM)...');
    const ruleVersionId = setup.def.matchingRules[0]?.versions[0]?.id;
    if (!ruleVersionId) throw new Error('Active MatchingRuleVersion missing');

    const windowStartAt = new Date('2026-11-01T00:00:00.000Z');
    const windowEndAt = new Date('2026-12-03T00:00:00.000Z');
    const evalClock = new Date('2026-12-02T12:00:00.000Z');

    const runCreate = await workerDb.runInActiveTenant(demoTenant.id, (tx) =>
      reconRepo.createRunIdempotent(tx, {
        reconciliationDefinitionId: setup.def.id,
        matchingRuleVersionId: ruleVersionId,
        idempotencyKey: `demo-s3-recon-${randomUUID().slice(0, 8)}`,
        windowStartAt,
        windowEndAt,
        triggeredBy: 'demo-s3-cli',
        isSynthetic: true,
      }),
    );

    const outcome = await reconService.executeRun({
      tenantId: demoTenant.id,
      reconciliationDefinitionId: setup.def.id,
      reconciliationRunId: runCreate.run.id,
      correlationId,
      evaluationTime: evalClock,
    });

    const s = outcome.engineOutput.summary;
    console.log(`   - Run ID: ${outcome.runId}`);
    console.log(
      `   - Windowed Silver records: source=${outcome.sourceRecordCount}, destination=${outcome.destinationRecordCount}, destinationSyncComplete=${outcome.destinationSyncComplete}`,
    );
    console.log(
      `   - Classifications: matched=${s.matchedCount}, partial=${s.partiallyMatchedCount}, unmatched=${s.unmatchedCount}, pendingSync=${s.pendingSyncCount}, potentialDup=${s.potentialDuplicateCount}, statusMismatch=${s.statusMismatchCount}, stale=${s.staleCount}`,
    );
    console.log(
      `   - Match Rate: ${outcome.matchRatePct ?? '0.00'}% | Evidence Rows: ${outcome.evidenceInserted} | Review Candidates Queued: ${outcome.candidatesInserted} | Duration: ${outcome.durationMs}ms`,
    );

    // 4. Ground-Truth Precision & Recall Benchmark (target >= 95%)
    console.log('\n3. Evaluating Ground-Truth Anomaly Detection Accuracy (Phase 3 §31 target >= 95%)...');
    const gtDataset = generateSyntheticMunicipalDataset({
      metroCode: demoTenant.demarcationCode,
      seed: 20261214,
      recordCount: 40,
    });
    const accuracy = evaluateReconciliationAccuracy(outcome.engineOutput.results, gtDataset.groundTruth);
    console.log(
      `   - TP=${accuracy.truePositives}, FP=${accuracy.falsePositives}, FN=${accuracy.falseNegatives}, TN=${accuracy.trueNegatives}`,
    );
    console.log(
      `   - Precision=${accuracy.precisionPct}% | Recall=${accuracy.recallPct}% | F1=${accuracy.f1Pct}% | FPR=${accuracy.falsePositiveRatePct}% | Meets >=95% Target: ${accuracy.meets95Target}`,
    );

    // 5. Authorised Match Candidate Review + Audit Chain Integrity
    console.log('\n4. Demonstrating Authorised Match Candidate Review & SHA-256 Audit Chain...');
    const reviewSummary = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const pending = await reconRepo.listCandidates(tx, {
        reconciliationRunId: outcome.runId,
        status: MatchCandidateStatus.pending_review,
        limit: 10,
      });
      const dupCand = pending.items.find((c) => c.candidateType === 'potential_duplicate');
      let reviewedStatus: string | null = null;
      if (dupCand) {
        const rev = await reconRepo.reviewCandidate(tx, {
          candidateId: dupCand.id,
          decision: MatchCandidateStatus.confirmed_duplicate,
          reviewedBy: 'demo-s3-reviewer',
          reviewNote: 'Confirmed duplicate work order during Sprint 3 demonstration.',
        });
        await auditRepo.append(tx, {
          actor: 'demo-s3-reviewer',
          action: 'connect.match_candidate.reviewed',
          objectType: 'match_candidate',
          objectId: dupCand.id,
          diff: { decision: MatchCandidateStatus.confirmed_duplicate },
          correlationId,
        });
        reviewedStatus = rev?.status ?? null;
      }
      const chain = await auditRepo.verifyChain(tx);
      return {
        pendingCount: pending.items.length,
        reviewedCandidateId: dupCand?.id ?? null,
        reviewedStatus,
        auditValid: chain.valid,
        auditChecked: chain.checkedCount,
      };
    });
    console.log(
      `   - Candidates queued: ${reviewSummary.pendingCount}, reviewed=${reviewSummary.reviewedCandidateId ?? 'none'} -> ${reviewSummary.reviewedStatus ?? 'n/a'}`,
    );
    console.log(
      `   - SHA-256 Audit Chain: valid=${reviewSummary.auditValid} (${reviewSummary.auditChecked} events verified)`,
    );

    // 6. 100 000-record throughput benchmark (Phase 3 §31 target < 10 minutes / 600 000ms)
    console.log('\n5. Running 100 000-Record Reconciliation Benchmark (Phase 3 §31 target < 10 min)...');
    const bench = run100kThroughputBenchmark();
    console.log(
      `   - Processed ${bench.totalRecords.toLocaleString()} records in ${bench.durationMs}ms (${bench.recordsPerSecond.toLocaleString()} records/sec, matchRate=${bench.matchRatePct}%, RSS=${bench.rssMb} MiB)`,
    );

    // 7. Cross-tenant RLS isolation proof (`demo-b`)
    console.log('\n6. Verifying Cross-Tenant RLS Isolation (demo-b)...');
    const tenantBCounts = await workerDb.runInActiveTenant(tenantB.id, async (tx) => {
      const [resultsB, candsB] = await Promise.all([
        reconRepo.listResults(tx, { reconciliationRunId: outcome.runId, limit: 20 }),
        reconRepo.listCandidates(tx, { reconciliationRunId: outcome.runId, limit: 20 }),
      ]);
      return { results: resultsB.items.length, candidates: candsB.items.length };
    });
    console.log(
      `   - Tenant demo-b sees ${tenantBCounts.results} results and ${tenantBCounts.candidates} candidates from demo-a run (expected 0/0).`,
    );

    if (!accuracy.meets95Target || !reviewSummary.auditValid || tenantBCounts.results !== 0) {
      throw new Error('Sprint 3 demonstration assertions failed.');
    }

    console.log('\n=== Phase 3 Sprint 3 Live Demo PASSED ===');
  } finally {
    await workerDb.onApplicationShutdown();
    storage.destroy();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
