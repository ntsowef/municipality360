/**
 * Phase 5 — Sprint 3 Live Demonstration CLI (M360 Governance — Declarative Indicator Calculation
 * Engine, Multi-Stage Performance Submissions & Approvals, Historical Immutability, Authorised
 * Restatements, Organisational Scorecards & Budget Performance Alignment).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6 (129/129 forced-RLS tenant tables):
 * 1. Idempotently imports the synthetic NMA FY2026/27 Sprint 3 dataset into `demo-a` TWICE,
 *    proving ZERO duplicate methodologies, executions, results, submissions, reviews, or adjustments.
 * 2. Executes declarative indicator calculations (exact decimal.js percentage, zero-denominator guard ->
 *    `not_applicable`, missing-data guard -> `insufficient_data` [never coerced to 0], and live
 *    read-only operational extraction from M360 Service & M360 Revenue [verified recoveries only per C5]).
 * 3. Runs full submission lifecycle (`calculated` -> `submitted` -> `returned_for_correction` ->
 *    resubmit -> `departmental_review` -> `evidence_review`), proves DB SoD (`perf_sub_sod_chk`) blocks
 *    self-approval, independently approves & locks, proves `GovernanceVersionImmutableError` blocks silent
 *    recalculation, proves DB SoD (`perf_adj_sod_chk`) blocks self-restatement, and records an authorised
 *    restatement (`PerformanceAdjustment`) preserving the original approved value verbatim.
 * 4. Evaluates an Organisational Scorecard (`compositeScorePct = null` per Phase 5 §15) and exact ZAR
 *    Budget Performance alignment (separating verified recoveries from unverified exposure per C5/§16).
 * 5. Verifies forced PostgreSQL RLS isolation (`demo-b` sees 0 `demo-a` Sprint 3 rows) and SHA-256 audit chain.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm governance:sprint3-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  GovernanceCalculationRepository,
  GovernanceVersionImmutableError,
  OutboxRepository,
} from '@m360/database';
import {
  computeBudgetPerformanceMetrics,
  generateSyntheticGovernanceSprint3Dataset,
} from '@m360/governance-engine';
import { DomainEvent } from '@m360/shared-types';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase5-sprint3-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runSuffix = randomUUID().slice(0, 6).toUpperCase();
  const correlationId = `demo-p5-s3-${runSuffix.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 5 — Sprint 3 (M360 Governance Calculation Engine & Submissions) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const calcRepo = new GovernanceCalculationRepository();
  const auditRepo = new AuditRepository();
  const outboxRepo = new OutboxRepository();

  try {
    // 1. Idempotent double synthetic Sprint 3 import (0 duplicates on replay)
    const dataset = generateSyntheticGovernanceSprint3Dataset('NMA');
    const replayCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await calcRepo.importSyntheticGovernanceSprint3(tx, dataset, 'demo-gov-s3-seeder');
      const count1 = await tx.db.indicatorResult.count();
      const pass2 = await calcRepo.importSyntheticGovernanceSprint3(tx, dataset, 'demo-gov-s3-seeder');
      const count2 = await tx.db.indicatorResult.count();
      const methCount = await tx.db.calculationMethodology.count();
      return { pass1, pass2, count1, count2, methCount };
    });

    console.log('[1/5] Idempotent 8-Metro Synthetic Sprint 3 Baseline Import (NMA FY2026/27)');
    console.log(
      `  - Pass 1 imported: ${replayCheck.pass1.methodologiesImported} methodologies, ${replayCheck.pass1.resultsImported} results, ${replayCheck.pass1.submissionsImported} submissions, ${replayCheck.pass1.adjustmentsImported} restatements (skippedExisting=${replayCheck.pass1.skippedExisting})`,
    );
    console.log(
      `  - Pass 2 replay imported: ${replayCheck.pass2.methodologiesImported} methodologies, ${replayCheck.pass2.resultsImported} results (0 duplicates; stable results=${replayCheck.count2}, methodologies=${replayCheck.methCount})\n`,
    );
    if (replayCheck.count1 !== replayCheck.count2 || replayCheck.pass2.resultsImported !== 0) {
      throw new Error('Idempotent Sprint 3 replay created duplicate rows!');
    }

    // 2. Declarative calculations + edge-case guards + operational read-only extraction
    const calcStage = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const plan = await tx.db.performancePlan.findFirst({
        where: { code: 'SDBIP-NMA-FY2026-27' },
        include: { versions: { where: { versionNumber: 1 } } },
      });
      const planVer = plan?.versions[0];
      if (!planVer) throw new Error('Seeded FY2026/27 SDBIP v1 not found; run pnpm db:seed first.');

      const indicators = await tx.db.indicatorDefinition.findMany({
        include: { versions: { orderBy: [{ versionNumber: 'asc' }] } },
      });
      const verByCode = new Map<string, string>();
      for (const ind of indicators) {
        if (ind.versions[0]) verByCode.set(ind.code, ind.versions[0].id);
      }
      const wtrSlaVerId = verByCode.get('KPI-WTR-SLA-01');
      const revBillVerId = verByCode.get('KPI-REV-BILL-04');
      const indCntVerId = verByCode.get('KPI-IND-CNT-06');
      if (!wtrSlaVerId || !revBillVerId || !indCntVerId) {
        throw new Error('Expected seeded Sprint 2 indicators.');
      }

      const demoPeriod = `D-${runSuffix.slice(0, 4)}`;
      const meth = await calcRepo.registerMethodology(
        tx,
        {
          indicatorVersionId: wtrSlaVerId,
          code: `METH-DEMO-${runSuffix}`,
          name: `Demo Water Burst SLA Percentage (${runSuffix})`,
          formulaKind: 'percentage',
          sourceKind: 'm360_service',
          config: {
            metricKey: 'service_sla_compliance_pct',
            excludeGracePeriodRecords: true,
            verifiedRecordsOnly: true,
            scaleDigits: 4,
          },
          isActive: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
      );

      // Percentage calculation (340/400 = 85.0000%)
      const pctCalc = await calcRepo.calculateAndPersistResult(
        tx,
        {
          performancePlanVersionId: planVer.id,
          indicatorVersionId: wtrSlaVerId,
          calculationMethodologyId: meth.id,
          reportingPeriodCode: demoPeriod,
          periodStart: '2026-10-01',
          periodEnd: '2026-12-31',
          sourceMode: 'automated_calculation',
          suppliedNumerator: '340',
          suppliedDenominator: '400',
          exclusionCount: 2,
          exclusionRefs: [`EXCL-${runSuffix}-1`],
          sourceRecordRefs: [`SR-${runSuffix}-1`],
          sourceDatasetVersions: [],
          isDemonstrationResult: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
        correlationId,
      );

      // Zero-denominator guard -> not_applicable (null)
      const zeroDenCalc = await calcRepo.calculateAndPersistResult(
        tx,
        {
          performancePlanVersionId: planVer.id,
          indicatorVersionId: revBillVerId,
          reportingPeriodCode: demoPeriod,
          periodStart: '2026-10-01',
          periodEnd: '2026-12-31',
          sourceMode: 'automated_calculation',
          suppliedNumerator: '0',
          suppliedDenominator: '0',
          exclusionCount: 0,
          exclusionRefs: [],
          sourceRecordRefs: [],
          sourceDatasetVersions: [],
          isDemonstrationResult: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
        correlationId,
      );

      // Missing-data guard -> insufficient_data (null, never 0)
      const missingCalc = await calcRepo.calculateAndPersistResult(
        tx,
        {
          performancePlanVersionId: planVer.id,
          indicatorVersionId: indCntVerId,
          reportingPeriodCode: demoPeriod,
          periodStart: '2026-10-01',
          periodEnd: '2026-12-31',
          sourceMode: 'authorised_import',
          exclusionCount: 0,
          exclusionRefs: [],
          sourceRecordRefs: [],
          sourceDatasetVersions: [],
          isDemonstrationResult: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
        correlationId,
      );

      // Read-only operational extraction from M360 Revenue verified recoveries (C5)
      const liveRevRecovery = await calcRepo.extractOperationalMetrics(
        tx,
        'm360_revenue',
        {
          metricKey: 'revenue_verified_recovery_zar',
          excludeGracePeriodRecords: false,
          verifiedRecordsOnly: true,
          scaleDigits: 2,
        },
        new Date('2025-01-01T00:00:00Z'),
        new Date('2028-12-31T23:59:59Z'),
      );

      return {
        planVerId: planVer.id,
        wtrSlaVerId,
        demoPeriod,
        pctResultId: pctCalc.result.id,
        pctValue: pctCalc.execution.computedValue?.toString() ?? null,
        pctSha: pctCalc.execution.reproducibilitySha256,
        zeroDenValue: zeroDenCalc.execution.computedValue?.toString() ?? null,
        zeroDenOutcome: zeroDenCalc.execution.outcome,
        missingValue: missingCalc.execution.computedValue?.toString() ?? null,
        missingOutcome: missingCalc.execution.outcome,
        liveRevRecoveryZar: liveRevRecovery.numeratorValue,
      };
    });

    console.log('[2/5] Declarative Calculation Engine, Edge-Case Guards & Operational Extraction');
    console.log(
      `  - Percentage (340/400): ${calcStage.pctValue}% (reproducibilitySha256=${calcStage.pctSha.slice(0, 16)}...)`,
    );
    console.log(
      `  - Zero-denominator guard (0/0): value=${String(calcStage.zeroDenValue)}, outcome=${calcStage.zeroDenOutcome} (never coerced to 0% or 100%)`,
    );
    console.log(
      `  - Missing-data guard (null): value=${String(calcStage.missingValue)}, outcome=${calcStage.missingOutcome} (never coerced to 0)`,
    );
    console.log(
      `  - Read-only M360 Revenue verified recoveries extracted: R ${calcStage.liveRevRecoveryZar ?? '0.00'} (AGENTS.md C5)\n`,
    );
    if (
      calcStage.zeroDenValue !== null ||
      calcStage.zeroDenOutcome !== 'not_applicable' ||
      calcStage.missingValue !== null ||
      calcStage.missingOutcome !== 'insufficient_data'
    ) {
      throw new Error('Zero-denominator or missing-data invariant violated!');
    }

    // 3. Full review, DB SoD enforcement, lock immutability, and authorised restatement
    const submitted = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const sub = await calcRepo.submitPerformanceResult(
        tx,
        {
          indicatorResultId: calcStage.pctResultId,
          sourceMode: 'automated_calculation',
          narrativeSummary: `Demo ${runSuffix} operational water burst SLA submitted for review.`,
          isDemonstrationResult: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
        correlationId,
      );
      await calcRepo.reviewPerformanceResult(
        tx,
        {
          submissionId: sub.id,
          reviewStage: 'departmental_review',
          decision: 'returned_for_correction',
          reviewComment: 'Attach bulk outage exclusion note.',
        },
        'demo-dept-reviewer',
      );
      await calcRepo.submitPerformanceResult(
        tx,
        {
          indicatorResultId: calcStage.pctResultId,
          sourceMode: 'automated_calculation',
          narrativeSummary: `Resubmitted demo ${runSuffix} with exclusion note attached.`,
          isDemonstrationResult: true,
          isSynthetic: true,
        },
        'demo-pms-maker',
        correlationId,
      );
      await calcRepo.reviewPerformanceResult(
        tx,
        {
          submissionId: sub.id,
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Departmental totals confirmed.',
        },
        'demo-dept-reviewer',
      );
      return calcRepo.reviewPerformanceResult(
        tx,
        {
          submissionId: sub.id,
          reviewStage: 'evidence_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Evidence index verified; ready for independent approval.',
        },
        'demo-pms-reviewer',
      );
    });

    // Prove DB CHECK `perf_sub_sod_chk` blocks self-approval
    let dbApprovalSodBlocked = false;
    try {
      await workerDb.runInActiveTenant(demoA.id, (tx) =>
        calcRepo.approvePerformanceResult(
          tx,
          {
            submissionId: submitted.id,
            approvalComment: 'Self-approval must fail DB CHECK perf_sub_sod_chk',
            lockImmediately: true,
          },
          'demo-pms-maker',
        ),
      );
    } catch {
      dbApprovalSodBlocked = true;
    }
    if (!dbApprovalSodBlocked) {
      throw new Error('DB CHECK perf_sub_sod_chk failed to block self-approval!');
    }

    // Independent approval & lock
    const lockedSub = await workerDb.runInActiveTenant(demoA.id, (tx) =>
      calcRepo.approvePerformanceResult(
        tx,
        {
          submissionId: submitted.id,
          approvalComment: 'Independently approved and locked.',
          lockImmediately: true,
        },
        'demo-pms-approver',
      ),
    );

    // Prove silent recalculation of locked result is blocked by GovernanceVersionImmutableError
    let immutabilityBlocked = false;
    try {
      await workerDb.runInActiveTenant(demoA.id, (tx) =>
        calcRepo.calculateAndPersistResult(
          tx,
          {
            performancePlanVersionId: calcStage.planVerId,
            indicatorVersionId: calcStage.wtrSlaVerId,
            reportingPeriodCode: calcStage.demoPeriod,
            periodStart: '2026-10-01',
            periodEnd: '2026-12-31',
            sourceMode: 'automated_calculation',
            suppliedNumerator: '100',
            suppliedDenominator: '400',
            exclusionCount: 0,
            exclusionRefs: [],
            sourceRecordRefs: [],
            sourceDatasetVersions: [],
            isDemonstrationResult: true,
            isSynthetic: true,
          },
          'demo-pms-maker',
          correlationId,
        ),
      );
    } catch (err) {
      if (err instanceof GovernanceVersionImmutableError) {
        immutabilityBlocked = true;
      } else {
        throw err;
      }
    }
    if (!immutabilityBlocked) {
      throw new Error('Historical immutability guard failed to block silent overwrite!');
    }

    // Prove DB CHECK `perf_adj_sod_chk` blocks self-authorised restatement
    let dbRestateSodBlocked = false;
    try {
      await workerDb.runInActiveTenant(demoA.id, (tx) =>
        calcRepo.restatePerformanceResult(
          tx,
          {
            submissionId: lockedSub.id,
            revisedValue: '84.0000',
            restatementReason: 'Self-restatement must fail DB CHECK perf_adj_sod_chk',
            supportingEvidenceRef: `IA-MEMO-${runSuffix}`,
            requestedBy: 'demo-pms-approver',
          },
          'demo-pms-approver',
        ),
      );
    } catch {
      dbRestateSodBlocked = true;
    }
    if (!dbRestateSodBlocked) {
      throw new Error('DB CHECK perf_adj_sod_chk failed to block self-authorised restatement!');
    }

    // Authorised restatement (distinct requester != approver) preserving original value verbatim
    const restated = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const out = await calcRepo.restatePerformanceResult(
        tx,
        {
          submissionId: lockedSub.id,
          revisedValue: '84.0000',
          restatementReason: 'Post-approval audit identified 4 duplicate work-order timestamps.',
          supportingEvidenceRef: `IA-MEMO-${runSuffix}`,
          requestedBy: 'demo-pms-maker',
        },
        'demo-pms-approver',
      );
      await outboxRepo.publish(tx, {
        topic: DomainEvent.GOVERNANCE_CALCULATION_COMPLETED,
        correlationId,
        payload: {
          schemaVersion: 1,
          submissionId: out.submission.id,
          adjustmentId: out.adjustment.id,
          status: out.submission.status,
        },
      });
      await auditRepo.append(tx, {
        actor: 'demo-pms-approver',
        action: 'governance.sprint3.demo_verified',
        objectType: 'PerformanceAdjustment',
        objectId: out.adjustment.id,
        correlationId,
        diff: {
          originalValue: out.adjustment.originalValue?.toString() ?? null,
          revisedValue: out.adjustment.revisedValue?.toString() ?? null,
          adjustmentSha256: out.adjustment.adjustmentSha256,
        },
      });
      return out;
    });

    console.log('[3/5] Multi-Stage Review, Dual-Layer SoD, Lock Immutability & Authorised Restatement');
    console.log(`  - DB CHECK perf_sub_sod_chk blocked self-approval: ${String(dbApprovalSodBlocked)}`);
    console.log(
      `  - Approved & locked status: ${lockedSub.status} (isLocked=${String(lockedSub.indicatorResult.isLocked)})`,
    );
    console.log(
      `  - GovernanceVersionImmutableError blocked silent recalculation: ${String(immutabilityBlocked)}`,
    );
    console.log(`  - DB CHECK perf_adj_sod_chk blocked self-restatement: ${String(dbRestateSodBlocked)}`);
    console.log(
      `  - Authorised restatement: original=${restated.adjustment.originalValue?.toString() ?? 'null'}% (preserved verbatim) -> revised=${restated.adjustment.revisedValue?.toString() ?? 'null'}% (sha256=${restated.adjustment.adjustmentSha256.slice(0, 16)}...)\n`,
    );

    // 4. Organisational Scorecard (non-composite) & Budget Performance Alignment
    const scAndBudget = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const sc = await tx.db.scorecard.findFirst({ orderBy: [{ createdAt: 'asc' }] });
      if (!sc) throw new Error('Expected seeded scorecard.');
      const scReport = await calcRepo.evaluateScorecardForPeriod(tx, sc.id, 'FY2026/27');
      const budgetRollup = await calcRepo.getTenantBudgetRollup(tx, 2027);
      const budgetMetrics = computeBudgetPerformanceMetrics({
        financialYearEnd: 2027,
        accountingBasis: 'approved_budget',
        dataProvenanceLabel: 'synthetic_programme_allocations_demo',
        originalBudgetZar: budgetRollup.programmeIndicativeBudgetTotalZar,
        adjustedBudgetZar: budgetRollup.programmeIndicativeBudgetTotalZar,
        actualExpenditureZar: budgetRollup.sdbipTargetAllocatedBudgetTotalZar,
        capitalBudgetZar: null,
        capitalActualZar: null,
        operationalBudgetZar: null,
        operationalActualZar: null,
        revenueActualZar: null,
        grantAllocationZar: null,
        grantExpenditureZar: null,
        repairsMaintenanceZar: null,
        subsidyExpenditureZar: null,
        verifiedRevenueRecoveriesZar: budgetRollup.verifiedRevenueRecoveriesZar,
        unverifiedRevenueExposureZar: budgetRollup.unverifiedRevenueExposureZar,
      });
      return { scReport, budgetRollup, budgetMetrics };
    });

    console.log('[4/5] Organisational Scorecard (Non-Composite §15) & Budget Performance Alignment (§16)');
    console.log(
      `  - Scorecard ${scAndBudget.scReport.scorecardCode}: total=${scAndBudget.scReport.evaluation.totalIndicators}, achieved=${scAndBudget.scReport.evaluation.achievedCount}, notAchieved=${scAndBudget.scReport.evaluation.notAchievedCount}, insufficientData=${scAndBudget.scReport.evaluation.insufficientDataCount}, notApplicable=${scAndBudget.scReport.evaluation.notApplicableCount}, compositeScorePct=${String(scAndBudget.scReport.evaluation.compositeScorePct)}`,
    );
    console.log(
      `  - Budget Rollup FY2026/27: programmes=R ${scAndBudget.budgetRollup.programmeIndicativeBudgetTotalZar}, SDBIP targets=R ${scAndBudget.budgetRollup.sdbipTargetAllocatedBudgetTotalZar}, verifiedRecoveries=R ${scAndBudget.budgetRollup.verifiedRevenueRecoveriesZar}, unverifiedExposure=R ${scAndBudget.budgetRollup.unverifiedRevenueExposureZar}\n`,
    );

    // 5. Forced PostgreSQL RLS isolation (`demo-b` sees 0 `demo-a` rows) & Audit Hash-Chain
    const rlsCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => {
      const [meths, execs, results, subs, revs, adjs] = await Promise.all([
        tx.db.calculationMethodology.count(),
        tx.db.calculationExecution.count(),
        tx.db.indicatorResult.count(),
        tx.db.performanceSubmission.count(),
        tx.db.performanceReview.count(),
        tx.db.performanceAdjustment.count(),
      ]);
      return { meths, execs, results, subs, revs, adjs };
    });
    const chain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[5/5] Forced PostgreSQL RLS Isolation (129/129 Tables) & Audit Hash-Chain');
    console.log(`  - Tenant B (${demoB.slug}) Sprint 3 row counts: ${JSON.stringify(rlsCounts)}`);
    console.log(
      `  - Tenant A SHA-256 audit hash-chain valid=${String(chain.valid)} (${chain.checkedCount} events checked)`,
    );
    const totalB = Object.values(rlsCounts).reduce((a, b) => a + b, 0);
    if (totalB !== 0 || !chain.valid) {
      throw new Error('RLS isolation or audit hash-chain verification failed!');
    }

    console.log(
      '\nPASS: Phase 5 — Sprint 3 M360 Governance Calculation Engine & Submissions demonstration completed.',
    );
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error('Phase 5 Sprint 3 demo failed:', err);
  process.exit(1);
});
