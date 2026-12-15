/**
 * Phase 5 — Sprint 1 Live Demonstration CLI (M360 Governance — Strategic Planning & IDP Management).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6 (105/105 forced-RLS tenant tables):
 * 1. Idempotently imports the synthetic NMA Sprint 1 governance baseline into `demo-a` TWICE consecutively,
 *    proving ZERO duplicate strategic plans, versions, KPAs, objectives, programmes, initiatives, or links.
 * 2. Executes a full versioned IDP lifecycle:
 *    - Creates a synthetic strategic plan + v1 draft, KPA, objective (with OrgUnit owner), programme, initiative,
 *      and objective-programme link.
 *    - Submits v1 as `demo-planner-maker`.
 *    - Proves maker-checker SoD blocks self-approval (`assertSegregatedActors` + DB `strat_plan_ver_sod_chk`).
 *    - Approves v1 as independent checker `demo-council-checker` with council resolution ref & SHA-256 snapshot.
 *    - Proves approved v1 is immutable (`GovernanceVersionImmutableError`).
 *    - Creates v2 amendment cloning v1, proves PostgreSQL `btree_gist` rejects overlapping active periods when
 *      `supersedePriorApproved = false` (`GovernanceOverlapConflictError`), then approves v2 cleanly preserving
 *      historical v1 as `superseded`.
 * 3. Verifies forced PostgreSQL RLS isolation (`demo-b` sees 0 `demo-a` governance records) and SHA-256 audit chain.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm governance:sprint1-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  GovernanceOverlapConflictError,
  GovernanceStrategyRepository,
  GovernanceVersionImmutableError,
  OutboxRepository,
} from '@m360/database';
import { generateSyntheticGovernanceDataset } from '@m360/governance-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase5-sprint1-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runSuffix = randomUUID().slice(0, 6).toUpperCase();
  const correlationId = `demo-p5-s1-${runSuffix.toLowerCase()}`;

  console.log('=== Municipal360 Phase 5 — Sprint 1 (M360 Governance Strategic Planning & IDP) Demo ===');
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const govRepo = new GovernanceStrategyRepository();
  const auditRepo = new AuditRepository();
  const outboxRepo = new OutboxRepository();

  try {
    // 1. Idempotent double synthetic baseline import (0 duplicates on replay)
    const dataset = generateSyntheticGovernanceDataset('NMA');
    const replayCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await govRepo.importSyntheticGovernanceBaseline(tx, dataset, 'demo-gov-seeder');
      const count1 = await govRepo.getOverviewSummary(tx);
      const pass2 = await govRepo.importSyntheticGovernanceBaseline(tx, dataset, 'demo-gov-seeder');
      const count2 = await govRepo.getOverviewSummary(tx);
      return { pass1, pass2, count1, count2 };
    });

    console.log('[1/5] Idempotent 8-Metro Synthetic Governance Baseline Import (NMA)');
    console.log(
      `  - Pass 1 imported: ${replayCheck.pass1.plansImported} plans, ${replayCheck.pass1.versionsImported} versions, ${replayCheck.pass1.kpasImported} KPAs, ${replayCheck.pass1.objectivesImported} objectives, ${replayCheck.pass1.programmesImported} programmes, ${replayCheck.pass1.initiativesImported} initiatives, ${replayCheck.pass1.linksImported} links`,
    );
    console.log(
      `  - Pass 2 replay imported: ${replayCheck.pass2.plansImported} plans, ${replayCheck.pass2.versionsImported} versions (0 duplicates)`,
    );
    console.log(
      `  - Stable totals: plans=${replayCheck.count2.totalPlans}, approvedVersions=${replayCheck.count2.approvedVersions}, objectives=${replayCheck.count2.totalObjectives}, programmes=${replayCheck.count2.totalProgrammes}, indicativeZAR=R${replayCheck.count2.totalIndicativeAllocationZar}\n`,
    );
    if (
      replayCheck.count1.totalPlans !== replayCheck.count2.totalPlans ||
      replayCheck.count1.totalObjectives !== replayCheck.count2.totalObjectives ||
      replayCheck.pass2.plansImported !== 0
    ) {
      throw new Error('Idempotent replay created duplicate governance rows!');
    }

    // 2. Full versioned IDP lifecycle: create -> populate -> submit -> DB SoD block -> independent approve
    const lifecycle = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const planCode = `IDP-DEMO-${runSuffix}`;
      const plan = await govRepo.createStrategicPlan(
        tx,
        {
          code: planCode,
          name: `Demo Cycle IDP FY2025/26–FY2029/30 (${runSuffix})`,
          planType: 'idp',
          municipalEntity: 'Demo A Core Administration',
          ownerOrgUnitCode: 'FIN-DEPT',
          cycleStartYear: 2026,
          cycleEndYear: 2030,
          initialVersionTitle: 'Approved 5-Year IDP Draft (Demo)',
          vision: 'Accountable, evidence-backed municipal delivery (Synthetic Demo)',
          mission: 'Align strategic objectives to verified operational performance (Synthetic Demo)',
          strategicPriorities: [
            { code: 'P1', title: 'Water & Sanitation Reliability (Demo)' },
            { code: 'P2', title: 'Billing & Revenue Integrity (Demo)' },
          ],
          effectiveFrom: '2025-07-01',
          effectiveTo: '2030-06-30',
          isDemonstrationPlan: true,
          isSynthetic: true,
        },
        'demo-planner-maker',
      );
      const initialVersion = plan.versions[0];
      if (!initialVersion) {
        throw new Error('Expected createStrategicPlan to create initial draft v1.');
      }
      const v1Id = initialVersion.id;

      const kpa = await govRepo.upsertKeyPerformanceArea(tx, {
        planVersionId: v1Id,
        code: 'KPA-DEMO-1',
        name: 'Basic Service Delivery Assurance (Demo)',
        displayOrder: 1,
        weightPct: '60.00',
        isDemonstrationKpa: true,
        isSynthetic: true,
      });

      const obj = await govRepo.upsertStrategicObjective(tx, {
        planVersionId: v1Id,
        keyPerformanceAreaId: kpa.id,
        code: 'OBJ-DEMO-1',
        name: 'Maintain Continuous Potable Water Supply (Demo)',
        expectedOutcome: 'Verified faster resolution of priority water supply incidents.',
        ownerOrgUnitCode: 'WATER-ENT',
        responsibleDepartment: 'Water & Sanitation Utility',
        responsibleOfficialRef: 'ROLE-EXEC-WATER-NMA',
        indicativeBudgetZar: '215000000.00',
        priorityOrder: 1,
        isSynthetic: true,
      });

      const prg = await govRepo.upsertStrategicProgramme(tx, {
        planVersionId: v1Id,
        code: 'PRG-DEMO-1',
        name: 'Water Main Turnaround Programme (Demo)',
        ownerOrgUnitCode: 'WATER-ENT',
        responsibleDepartment: 'Water & Sanitation Utility',
        budgetReference: `SYNTH-VOTE-${runSuffix}`,
        indicativeAllocationZar: '190000000.00',
        startDate: '2025-07-01',
        endDate: '2030-06-30',
        status: 'active',
        isSynthetic: true,
      });

      await govRepo.upsertStrategicInitiative(tx, {
        strategicProgrammeId: prg.id,
        code: 'INIT-DEMO-1',
        name: 'Ward 1 Reticulation Valve Replacement (Demo)',
        ownerOrgUnitCode: 'WATER-ENT',
        wardCode: 'WARD-01',
        indicativeBudgetZar: '55000000.00',
        plannedStartDate: '2026-07-01',
        plannedEndDate: '2027-06-30',
        status: 'in_progress',
        isSynthetic: true,
      });

      await govRepo.linkObjectiveToProgramme(tx, {
        strategicObjectiveId: obj.id,
        strategicProgrammeId: prg.id,
        contributionNotes: 'Direct infrastructure delivery programme',
        allocationWeightPct: '100.00',
        isSynthetic: true,
      });

      await govRepo.submitStrategicPlanVersion(tx, v1Id, 'demo-planner-maker');

      await auditRepo.append(tx, {
        actor: 'demo-planner-maker',
        action: 'governance.strategic_plan_version.submit',
        objectType: 'StrategicPlanVersion',
        objectId: v1Id,
        correlationId,
        diff: { planCode, versionNumber: 1, status: 'in_review' },
      });

      return { planId: plan.id, planCode, v1Id };
    });

    // Prove DB-level SoD blocks self-approval
    const selfApprovalBlocked = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      try {
        await govRepo.approveStrategicPlanVersion(
          tx,
          {
            planVersionId: lifecycle.v1Id,
            councilResolutionRef: `SYNTH-SELF-${runSuffix}`,
            supersedePriorApproved: true,
            markAsAmended: false,
          },
          'demo-planner-maker',
        );
        return false;
      } catch (err) {
        if (err instanceof Error && err.message.includes('strat_plan_ver_sod_chk')) {
          return true;
        }
        throw err;
      }
    });
    if (!selfApprovalBlocked) {
      throw new Error('Expected DB CHECK constraint strat_plan_ver_sod_chk to block self-approval!');
    }

    // Independent approval
    const approvedV1 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const res = await govRepo.approveStrategicPlanVersion(
        tx,
        {
          planVersionId: lifecycle.v1Id,
          councilResolutionRef: `SYNTH-RES-${runSuffix}-V1`,
          approvalNotes: 'Approved by independent checker in Phase 5 Sprint 1 demo.',
          supersedePriorApproved: true,
          markAsAmended: false,
        },
        'demo-council-checker',
      );
      await auditRepo.append(tx, {
        actor: 'demo-council-checker',
        action: 'governance.strategic_plan_version.approve',
        objectType: 'StrategicPlanVersion',
        objectId: res.id,
        correlationId,
        diff: { status: res.status, snapshotSha256: res.snapshotSha256 },
      });
      await outboxRepo.publish(tx, {
        topic: 'governance.strategic_plan_version.approved',
        correlationId,
        payload: { schemaVersion: 1, planId: lifecycle.planId, planVersionId: res.id, versionNumber: 1 },
      });
      return res;
    });

    console.log('[2/5] Maker-Checker SoD & Independent IDP Approval');
    console.log(`  - Plan '${lifecycle.planCode}' v1 submitted by 'demo-planner-maker'`);
    console.log('  - Self-approval attempt: BLOCKED by PostgreSQL CHECK (strat_plan_ver_sod_chk)');
    console.log(
      `  - Approved by 'demo-council-checker': status=${approvedV1.status}, sha256=${approvedV1.snapshotSha256.slice(0, 16)}...\n`,
    );

    // 3. Immutability + v2 clone + btree_gist non-overlap + historical preservation
    const immutabilityBlocked = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      try {
        await govRepo.upsertKeyPerformanceArea(tx, {
          planVersionId: lifecycle.v1Id,
          code: 'KPA-MUTATE-LOCKED',
          name: 'Blocked Mutation',
          displayOrder: 2,
          isDemonstrationKpa: true,
          isSynthetic: true,
        });
        return false;
      } catch (err) {
        if (err instanceof GovernanceVersionImmutableError) return true;
        throw err;
      }
    });
    if (!immutabilityBlocked) {
      throw new Error('Expected approved version mutation to throw GovernanceVersionImmutableError!');
    }

    const v2 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const created = await govRepo.createStrategicPlanVersion(
        tx,
        {
          strategicPlanId: lifecycle.planId,
          title: 'Mid-Term IDP Amendment FY2026/27 (Demo)',
          effectiveFrom: '2026-07-01',
          effectiveTo: '2030-06-30',
          amendmentReason: 'Demonstrating cloned v2 amendment and historical v1 superseding.',
          cloneFromVersionId: lifecycle.v1Id,
          strategicPriorities: [{ code: 'P1', title: 'Water & Sanitation Reliability (Demo)' }],
          isDemonstrationPlan: true,
          isSynthetic: true,
        },
        'demo-planner-maker',
      );
      await govRepo.submitStrategicPlanVersion(tx, created.id, 'demo-planner-maker');
      return created;
    });

    const overlapBlocked = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      try {
        await govRepo.approveStrategicPlanVersion(
          tx,
          {
            planVersionId: v2.id,
            councilResolutionRef: `SYNTH-RES-${runSuffix}-V2`,
            supersedePriorApproved: false,
            markAsAmended: true,
          },
          'demo-council-checker',
        );
        return false;
      } catch (err) {
        if (err instanceof GovernanceOverlapConflictError) return true;
        throw err;
      }
    });
    if (!overlapBlocked) {
      throw new Error('Expected overlapping active period to throw GovernanceOverlapConflictError!');
    }

    const finalPlan = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await govRepo.approveStrategicPlanVersion(
        tx,
        {
          planVersionId: v2.id,
          councilResolutionRef: `SYNTH-RES-${runSuffix}-V2`,
          supersedePriorApproved: true,
          markAsAmended: true,
        },
        'demo-council-checker',
      );
      return govRepo.findPlanById(tx, lifecycle.planId);
    });

    const v1Status = finalPlan?.versions.find((v) => v.versionNumber === 1)?.status;
    const v2Status = finalPlan?.versions.find((v) => v.versionNumber === 2)?.status;

    console.log('[3/5] Historical Immutability, v2 Cloning & btree_gist Non-Overlap');
    console.log('  - Edit on approved v1: BLOCKED (GovernanceVersionImmutableError)');
    console.log(
      `  - Cloned v2 drafted with ${v2._count.keyPerformanceAreas} KPA, ${v2._count.objectives} objective, ${v2._count.programmes} programme`,
    );
    console.log(
      '  - Overlap with supersedePriorApproved=false: BLOCKED (btree_gist strat_plan_ver_active_no_overlap)',
    );
    console.log(`  - Clean v2 approval: v2=${v2Status}, historical v1=${v1Status}\n`);

    if (v1Status !== 'superseded' || v2Status !== 'amended') {
      throw new Error(`Unexpected final statuses: v1=${String(v1Status)}, v2=${String(v2Status)}`);
    }

    // 4. Cross-tenant forced RLS isolation check on demo-b
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, (tx) => govRepo.getOverviewSummary(tx));
    console.log('[4/5] Cross-Tenant Forced-RLS Isolation Check (demo-b)');
    console.log(
      `  - demo-b (${demoB.demarcationCode}) visible demo-a records: plans=${demoBCounts.totalPlans}, objectives=${demoBCounts.totalObjectives}, programmes=${demoBCounts.totalProgrammes}\n`,
    );
    if (
      demoBCounts.totalPlans !== 0 ||
      demoBCounts.totalObjectives !== 0 ||
      demoBCounts.totalProgrammes !== 0
    ) {
      throw new Error('Cross-tenant RLS isolation failure: demo-b saw non-zero governance rows!');
    }

    // 5. Tamper-evident SHA-256 audit hash-chain verification
    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));
    console.log('[5/5] Tamper-Evident Audit Hash-Chain Verification (demo-a)');
    console.log(`  - Chain valid=${auditChain.valid}, events verified=${auditChain.checkedCount}\n`);
    if (!auditChain.valid) {
      throw new Error(`Audit hash chain invalid at seq ${String(auditChain.brokenAtSeq)}`);
    }

    console.log('Phase 5 Sprint 1 demonstration PASSED cleanly.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error('Phase 5 Sprint 1 demonstration FAILED:', err);
  process.exit(1);
});
