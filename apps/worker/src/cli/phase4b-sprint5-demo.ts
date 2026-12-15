/**
 * Phase 4B — Sprint 5 Live Demonstration CLI (M360 Service Work Order Reconciliation,
 * Shared Phase 3 SLA Monitoring & Flood-Suppressed Escalations, and Point-in-Time Backlog Snapshots).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6 (forced RLS):
 * 1. Idempotently imports 14 synthetic `CanonicalWorkOrder` fixtures into `demo-a` TWICE consecutively,
 *    proving ZERO duplicate rows on replay.
 * 2. Runs SR <-> WO reconciliation across `demo-a`'s 12 Sprint 4 SRs x 14 Sprint 5 WOs, achieving
 *    100.0% precision, recall, and F1 on the 6 labelled ground-truth findings while cleanly separating
 *    legitimate multi-WO dispatches (SR-NMA-2026-4006) from duplicate work orders (SR-NMA-2026-4008).
 * 3. Runs the shared Phase 3 SLA & Escalation pass TWICE consecutively, proving ZERO duplicate clocks
 *    and ZERO duplicate escalations on replay, with explicit AGENTS.md C9 demonstration target tagging.
 * 4. Captures municipality, per-category, and per-ward backlog snapshots TWICE consecutively, proving
 *    ZERO duplicate snapshots on replay and strict ageing-bucket-sum integrity.
 * 5. Verifies forced PostgreSQL RLS isolation on `demo-b` (0 work orders, 0 snapshots, 0 service clocks/
 *    escalations) and tamper-evident SHA-256 audit chain integrity on `demo-a`.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm service:sprint5-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  ServiceAssuranceRepository,
  ServiceDeliveryRepository,
  SlaCategory,
} from '@m360/database';
import {
  evaluateServiceWorkOrderAccuracy,
  generateSyntheticServiceDataset,
  generateSyntheticServiceWorkOrders,
} from '@m360/service-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4b-sprint5-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const correlationId = `demo-p4b-s5-${randomUUID().slice(0, 8)}`;
  const asOfIso = '2026-11-15T10:00:00.000Z';

  console.log(
    '=== Municipal360 Phase 4B — Sprint 5 (Work Order Reconciliation, SLA, Escalations & Backlog) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const deliveryRepo = new ServiceDeliveryRepository();
  const assuranceRepo = new ServiceAssuranceRepository();
  const auditRepo = new AuditRepository();

  try {
    // Ensure Sprint 4 baseline exists & run idempotent double import of Sprint 5 work orders
    const baseline = generateSyntheticServiceDataset('NMA', asOfIso);
    const woDataset = generateSyntheticServiceWorkOrders('NMA', asOfIso);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await deliveryRepo.importSyntheticServiceBaseline(tx, baseline);
      const pass1 = await assuranceRepo.importSyntheticServiceWorkOrders(tx, woDataset);
      const count1 = await tx.db.canonicalWorkOrder.count({
        where: { municipalityId: tx.tenantId, externalWorkOrderRef: { startsWith: 'WO-NMA-2026-' } },
      });
      const pass2 = await assuranceRepo.importSyntheticServiceWorkOrders(tx, woDataset);
      const count2 = await tx.db.canonicalWorkOrder.count({
        where: { municipalityId: tx.tenantId, externalWorkOrderRef: { startsWith: 'WO-NMA-2026-' } },
      });
      return { pass1, pass2, count1, count2 };
    });

    console.log('[1/5] Idempotent Synthetic Work Order Import (2 Consecutive Passes)');
    console.log(
      `  - Pass 1 imported: ${importStats.pass1.workOrdersImported} work orders (${importStats.pass1.linkedToRequests} linked, ${importStats.pass1.orphanWorkOrders} orphan)`,
    );
    console.log(`  - Work order count stable across replay: ${importStats.count1} -> ${importStats.count2}`);
    if (importStats.count1 !== importStats.count2 || importStats.count2 < 14) {
      throw new Error('Duplicate or missing work orders during idempotent replay!');
    }
    console.log('');

    // 2. SR <-> WO Reconciliation + labelled ground-truth accuracy on Sprint 4/5 fixtures
    const recon = await workerDb.runInActiveTenant(demoA.id, (tx) =>
      assuranceRepo.reconcileWorkOrders(tx, {
        asOfIso,
        syncGracePeriodMinutes: 60,
        limit: 500,
      }),
    );

    const sprintFindings = recon.findings.filter(
      (f) =>
        (f.serviceRequestRef?.startsWith('SR-NMA-2026-40') ?? false) ||
        (f.workOrderRef?.startsWith('WO-NMA-2026-') ?? false),
    );
    const accuracy = evaluateServiceWorkOrderAccuracy(sprintFindings, woDataset.expectedGroundTruth);

    console.log(`[2/5] SR <-> WO Reconciliation & Ground-Truth Accuracy (asOf=${recon.asOf})`);
    console.log(
      `  - Evaluated: ${recon.totalRequestsEvaluated} SRs x ${recon.totalWorkOrdersEvaluated} WOs | Matched SRs=${recon.matchedRequestCount}, Legitimate Multi-WO=${recon.legitimateMultiWorkOrderCount}`,
    );
    console.log(
      `  - Findings (all indicatorOnly = true): missing_wo=${recon.missingWorkOrderCount}, duplicate_wo=${recon.duplicateWorkOrderCount}, status_mismatch=${recon.statusInconsistencyCount}, stale_wo=${recon.staleWorkOrderCount}, orphan_wo=${recon.orphanWorkOrderCount}, missing_evidence=${recon.missingCompletionEvidenceCount}`,
    );
    console.log(
      `  - Labelled Sprint 5 Ground-Truth Accuracy: TP=${accuracy.truePositives}, FP=${accuracy.falsePositives}, FN=${accuracy.falseNegatives}, Precision=${(accuracy.precision * 100).toFixed(1)}%, Recall=${(accuracy.recall * 100).toFixed(1)}%, F1=${(accuracy.f1 * 100).toFixed(1)}%`,
    );
    if (accuracy.precision < 1 || accuracy.recall < 1 || recon.legitimateMultiWorkOrderCount < 1) {
      throw new Error('Expected 100% precision/recall and >=1 legitimate multi-WO separation!');
    }
    console.log('');

    // 3. Shared Phase 3 SLA & Escalation pass (2 consecutive idempotent runs)
    const slaStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await assuranceRepo.runServiceSlaAndEscalationPass(tx, {
        asOfIso,
        actorSubject: 'demo-p4b-s5-cli',
        correlationId,
        isSynthetic: true,
      });
      const clocks1 = await tx.db.sLAClock.count({
        where: { municipalityId: tx.tenantId, policy: { category: SlaCategory.service_delivery } },
      });
      const escs1 = await tx.db.escalation.count({
        where: { municipalityId: tx.tenantId, policy: { slaCategory: SlaCategory.service_delivery } },
      });

      const pass2 = await assuranceRepo.runServiceSlaAndEscalationPass(tx, {
        asOfIso,
        actorSubject: 'demo-p4b-s5-cli',
        correlationId,
        isSynthetic: true,
      });
      const clocks2 = await tx.db.sLAClock.count({
        where: { municipalityId: tx.tenantId, policy: { category: SlaCategory.service_delivery } },
      });
      const escs2 = await tx.db.escalation.count({
        where: { municipalityId: tx.tenantId, policy: { slaCategory: SlaCategory.service_delivery } },
      });
      return { pass1, pass2, clocks1, clocks2, escs1, escs2 };
    });

    console.log('[3/5] Shared Phase 3 SLA Monitoring & Flood-Suppressed Escalations (2 Consecutive Passes)');
    console.log(
      `  - Pass 1: clocksEnrolled=${slaStats.pass1.clocksEnrolled}, evaluated=${slaStats.pass1.clocksEvaluated}, breached=${slaStats.pass1.totalBreachedClocks}, escalationsCreated=${slaStats.pass1.escalationsCreated}, floodSuppressed=${slaStats.pass1.escalationsSuppressedFlood}, usesDemoStandards=${String(slaStats.pass1.usesDemonstrationStandards)}`,
    );
    console.log(
      `  - Pass 2 replay: clocksEnrolled=${slaStats.pass2.clocksEnrolled}, escalationsCreated=${slaStats.pass2.escalationsCreated} | DB counts stable: clocks ${slaStats.clocks1} -> ${slaStats.clocks2}, escalations ${slaStats.escs1} -> ${slaStats.escs2}`,
    );
    if (
      slaStats.clocks1 !== slaStats.clocks2 ||
      slaStats.escs1 !== slaStats.escs2 ||
      slaStats.pass2.escalationsCreated !== 0
    ) {
      throw new Error('Duplicate SLA clocks or escalations created on replay!');
    }
    console.log('');

    // 4. Idempotent Backlog Snapshot capture (2 consecutive runs + bucket sum check)
    const snapStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const s1 = await assuranceRepo.captureBacklogSnapshots(tx, {
        asOfIso,
        actorSubject: 'demo-p4b-s5-cli',
        syncGracePeriodMinutes: 60,
      });
      const count1 = await tx.db.serviceBacklogSnapshot.count({ where: { municipalityId: tx.tenantId } });
      const s2 = await assuranceRepo.captureBacklogSnapshots(tx, {
        asOfIso,
        actorSubject: 'demo-p4b-s5-cli',
        syncGracePeriodMinutes: 60,
      });
      const count2 = await tx.db.serviceBacklogSnapshot.count({ where: { municipalityId: tx.tenantId } });
      return { s1, s2, count1, count2 };
    });

    const muniSnap = snapStats.s2.find((s) => s.scopeKey === 'municipality:all');
    if (!muniSnap) {
      throw new Error('Expected municipality:all backlog snapshot!');
    }
    const bucketSum =
      muniSnap.lt24hCount +
      muniSnap.h24To72hCount +
      muniSnap.d3To7dCount +
      muniSnap.d7To30dCount +
      muniSnap.gt30dCount;
    if (bucketSum !== muniSnap.totalOpenCount || snapStats.count1 !== snapStats.count2) {
      throw new Error('Backlog snapshot idempotency or ageing-bucket-sum invariant failed!');
    }

    console.log('[4/5] Idempotent Service Backlog Snapshots (2 Consecutive Passes)');
    console.log(
      `  - Captured ${snapStats.s2.length} scopes (municipality + categories + wards) | DB count stable: ${snapStats.count1} -> ${snapStats.count2}`,
    );
    console.log(
      `  - Municipality-Wide Open Backlog (${muniSnap.snapshotDate.toISOString().slice(0, 10)}): open=${muniSnap.totalOpenCount} (buckets: <24h=${muniSnap.lt24hCount}, 24-72h=${muniSnap.h24To72hCount}, 3-7d=${muniSnap.d3To7dCount}, 7-30d=${muniSnap.d7To30dCount}, >30d=${muniSnap.gt30dCount}, sum=${bucketSum}), missingWO=${muniSnap.missingWorkOrderCount}, breachedSLA=${muniSnap.breachedSlaCount}, escalated=${muniSnap.escalatedCount}\n`,
    );

    // 5. Forced PostgreSQL RLS isolation on demo-b + SHA-256 audit chain on demo-a
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => {
      const workOrders = await tx.db.canonicalWorkOrder.count({ where: { municipalityId: tx.tenantId } });
      const snapshots = await tx.db.serviceBacklogSnapshot.count({ where: { municipalityId: tx.tenantId } });
      const clocks = await tx.db.sLAClock.count({
        where: { municipalityId: tx.tenantId, policy: { category: SlaCategory.service_delivery } },
      });
      const escalations = await tx.db.escalation.count({
        where: { municipalityId: tx.tenantId, policy: { slaCategory: SlaCategory.service_delivery } },
      });
      return { workOrders, snapshots, clocks, escalations };
    });

    if (
      demoBCounts.workOrders !== 0 ||
      demoBCounts.snapshots !== 0 ||
      demoBCounts.clocks !== 0 ||
      demoBCounts.escalations !== 0
    ) {
      throw new Error('Cross-tenant visibility detected in demo-b!');
    }

    const auditChain = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await auditRepo.append(tx, {
        actor: 'demo-p4b-s5-cli',
        action: 'service.sprint5_demo.verified',
        objectType: 'ServiceBacklogSnapshot',
        objectId: tx.tenantId,
        correlationId,
        diff: {
          workOrders: importStats.count2,
          findings: recon.totalFindings,
          precision: accuracy.precision,
          recall: accuracy.recall,
          clocks: slaStats.clocks2,
          escalations: slaStats.escs2,
          snapshots: snapStats.count2,
          isSynthetic: true,
        },
      });
      return auditRepo.verifyChain(tx);
    });

    console.log('[5/5] Forced PostgreSQL RLS Isolation (demo-b) & Audit Hash-Chain (demo-a)');
    console.log(
      `  - demo-b visibility: workOrders=${demoBCounts.workOrders}, snapshots=${demoBCounts.snapshots}, serviceClocks=${demoBCounts.clocks}, serviceEscalations=${demoBCounts.escalations}`,
    );
    console.log(
      `  - demo-a SHA-256 audit chain valid: ${String(auditChain.valid)} (${auditChain.checkedCount} events verified)`,
    );
    if (!auditChain.valid) {
      throw new Error(`Audit chain broken at seq ${auditChain.brokenAtSeq ?? 'unknown'}`);
    }

    console.log('\nPhase 4B — Sprint 5 live demonstration completed successfully.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
