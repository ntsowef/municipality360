/**
 * Phase 4C — Sprint 10 Live Demonstration CLI (M360 Indigent Benefit Packages,
 * Account & Meter Associations, Benefit Allocations & Approved Debt Relief Applications):
 * - Check 1: Zero-duplicate idempotent double import across all 4 Sprint 10 forced-RLS tables
 * - Check 2: C9 regulatory honesty guard blocking non-demonstration benefit schedules without councilResolutionRef
 * - Check 3: Flexible benefit allocations covering formal accounts (Scenarios #12 & #13), communal standpipes
 *   & informal settlement vouchers (accountless households without requiring M360 Revenue) + DB SoD
 * - Check 4: Debt Relief C3 read-only ERP instruction (`requiresExternalErpExecution = true`), C5 separation
 *   (`Requested` vs `Approved` vs `Verified Applied`), and two-stage DB SoD (`decidedBy != submittedBy`, `verifiedBy != decidedBy`)
 * - Check 5: Forced PostgreSQL RLS isolation on `demo-b` (0 Sprint 10 rows leaked across tenants)
 * - Check 6: SHA-256 hash-chained `audit_event` integrity verification
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm indigent:sprint10-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  IndigentAssessmentRepository,
  IndigentBenefitsC9Error,
  IndigentBenefitsRepository,
  IndigentBenefitsSodError,
  IndigentFoundationRepository,
  IndigentLifecycleRepository,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint10Dataset,
  generateSyntheticIndigentSprint7Dataset,
  generateSyntheticIndigentSprint8Dataset,
  generateSyntheticIndigentSprint9Dataset,
} from '@m360/indigent-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4c-sprint10-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const correlationId = `demo-p4c-s10-${runTag.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 4C — Sprint 10 (Benefit Packages, Account/Meter Associations, Allocations & Debt Relief) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Tenant B (RLS isolation target): ${demoB.slug} (${demoB.demarcationCode})`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const foundationRepo = new IndigentFoundationRepository();
  const assessRepo = new IndigentAssessmentRepository();
  const lifecycleRepo = new IndigentLifecycleRepository();
  const benefitsRepo = new IndigentBenefitsRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Idempotent Double Import (2 Consecutive Passes -> 0 duplicates across all 4 Sprint 10 tables)
    const s7 = generateSyntheticIndigentSprint7Dataset(demoA.demarcationCode);
    const s8 = generateSyntheticIndigentSprint8Dataset(demoA.demarcationCode);
    const s9 = generateSyntheticIndigentSprint9Dataset(demoA.demarcationCode);
    const s10 = generateSyntheticIndigentSprint10Dataset(demoA.demarcationCode);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await foundationRepo.importSyntheticIndigentSprint7(tx, s7, 'demo-p4c-s10-cli');
      await assessRepo.importSyntheticIndigentSprint8(tx, s8, 'demo-p4c-s10-cli');
      await lifecycleRepo.importSyntheticIndigentSprint9(tx, s9);

      const pass1 = await benefitsRepo.importSyntheticIndigentSprint10(tx, s10, 'demo-p4c-s10-cli');
      const counts1 = {
        types: await tx.db.benefitType.count({ where: { municipalityId: tx.tenantId } }),
        packages: await tx.db.benefitPackage.count({ where: { municipalityId: tx.tenantId } }),
        allocations: await tx.db.benefitAllocation.count({ where: { municipalityId: tx.tenantId } }),
        debtRelief: await tx.db.debtReliefApplication.count({ where: { municipalityId: tx.tenantId } }),
      };

      const pass2 = await benefitsRepo.importSyntheticIndigentSprint10(tx, s10, 'demo-p4c-s10-cli');
      const counts2 = {
        types: await tx.db.benefitType.count({ where: { municipalityId: tx.tenantId } }),
        packages: await tx.db.benefitPackage.count({ where: { municipalityId: tx.tenantId } }),
        allocations: await tx.db.benefitAllocation.count({ where: { municipalityId: tx.tenantId } }),
        debtRelief: await tx.db.debtReliefApplication.count({ where: { municipalityId: tx.tenantId } }),
      };

      const zeroDuplicates =
        counts1.types === counts2.types &&
        counts1.packages === counts2.packages &&
        counts1.allocations === counts2.allocations &&
        counts1.debtRelief === counts2.debtRelief &&
        pass2.benefitTypesImported === 0 &&
        pass2.benefitPackagesImported === 0 &&
        pass2.allocationsImported === 0 &&
        pass2.debtReliefImported === 0;

      const summary = await benefitsRepo.getBenefitsSummary(tx);
      return { pass1, pass2, counts2, zeroDuplicates, summary };
    });

    console.log('[Check 1] Idempotent Double Import (4 Forced-RLS Sprint 10 Tables)');
    console.log(
      `  Counts: types=${String(importStats.counts2.types)}, packages=${String(importStats.counts2.packages)}, allocations=${String(importStats.counts2.allocations)}, debtRelief=${String(importStats.counts2.debtRelief)}`,
    );
    console.log(
      `  Delivery states: approved_not_yet_allocated(S#12)=${String(importStats.summary.approvedNotYetAllocatedCount)}, allocated_pending_delivery(S#13)=${String(importStats.summary.allocatedPendingDeliveryCount)}, accountless_or_communal=${String(importStats.summary.accountlessOrCommunalAllocations)}`,
    );
    if (!importStats.zeroDuplicates) {
      throw new Error('Sprint 10 idempotent double import produced unexpected duplicates.');
    }
    console.log('  PASS: Second import created 0 duplicate records across all 4 tables.\n');

    // 2. C9 Council-Resolution Regulatory Guard
    const c9Blocked = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      try {
        await benefitsRepo.upsertBenefitType(
          tx,
          {
            code: `C9-FAIL-${runTag}`,
            name: 'Unresolved Official Tariff Attempt',
            category: 'free_basic_water',
            unitType: 'kilolitres_per_month',
            monthlyQuantityAllowance: '6.0000',
            isDemonstrationSchedule: false,
            councilResolutionRef: null,
            isSynthetic: true,
          },
          'demo-p4c-s10-cli',
        );
        return false;
      } catch (err) {
        return err instanceof IndigentBenefitsC9Error;
      }
    });
    console.log('[Check 2] AGENTS.md C9 Honesty Guard (Non-Demonstration Schedule)');
    if (!c9Blocked) {
      throw new Error('Expected IndigentBenefitsC9Error when councilResolutionRef is missing.');
    }
    console.log(
      '  PASS: Non-demonstration BenefitType without councilResolutionRef rejected with IndigentBenefitsC9Error.\n',
    );

    // 3. Accountless/Informal Voucher Allocation + Maker-Checker DB SoD + C4 Non-Disconnection
    const allocCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const reg = await tx.db.indigentRegistration.findFirstOrThrow({
        where: {
          municipalityId: tx.tenantId,
          registrationRef: `REG-${demoA.demarcationCode}-2026-7002`,
        },
      });
      const pkg = await tx.db.benefitPackage.findFirstOrThrow({
        where: {
          municipalityId: tx.tenantId,
          packageCode: `PKG-${demoA.demarcationCode}-INFORMAL-V1`,
        },
      });
      const bt = await tx.db.benefitType.findFirstOrThrow({
        where: { municipalityId: tx.tenantId, code: 'FBE-ELEC' },
      });

      const created = await benefitsRepo.createBenefitAllocation(
        tx,
        {
          registrationId: reg.id,
          benefitPackageId: pkg.id,
          benefitTypeId: bt.id,
          allocationRef: `ALLOC-DEMO-${runTag}`,
          associationMode: 'informal_settlement_voucher',
          customerAccountId: null,
          meterId: null,
          allocatedMonthlyQuantity: '50.0000',
          allocatedMonthlyValueZar: '145.00',
          effectiveFrom: '2026-07-01',
          effectiveTo: '2027-06-30',
          deliveryState: 'approved_not_yet_allocated',
          notes: 'Live Sprint 10 demo accountless informal voucher allocation.',
          isSynthetic: true,
        },
        'demo-alloc-maker',
      );

      let selfAuthBlocked = false;
      try {
        await benefitsRepo.authoriseBenefitAllocation(tx, {
          allocationId: created.id,
          authorisedBy: 'demo-alloc-maker',
        });
      } catch (err) {
        selfAuthBlocked = err instanceof IndigentBenefitsSodError;
      }

      const authorised = await benefitsRepo.authoriseBenefitAllocation(tx, {
        allocationId: created.id,
        authorisedBy: 'demo-alloc-approver',
        deliveryState: 'allocated_pending_delivery',
      });

      const suspended = await benefitsRepo.updateBenefitAllocationStatus(tx, {
        allocationId: authorised.id,
        targetStatus: 'suspended',
        reason: 'Temporary voucher reissue pending address update (essential services stay protected).',
      });

      await auditRepo.append(tx, {
        actor: 'demo-alloc-approver',
        action: 'indigent.sprint10_demo.allocation_verified',
        objectType: 'BenefitAllocation',
        objectId: suspended.id,
        correlationId,
        diff: {
          allocationRef: suspended.allocationRef,
          associationMode: suspended.associationMode,
          essentialServicesProtected: suspended.essentialServicesProtected,
        },
      });

      return {
        allocationRef: suspended.allocationRef,
        selfAuthBlocked,
        authorisedStatus: authorised.allocationStatus,
        finalStatus: suspended.allocationStatus,
        essentialServicesProtected: suspended.essentialServicesProtected,
        noRevenueFkRequired: suspended.customerAccountId === null && suspended.meterId === null,
      };
    });

    console.log('[Check 3] Accountless Informal Allocation + DB SoD + C4 Non-Disconnection');
    if (
      !allocCheck.selfAuthBlocked ||
      allocCheck.authorisedStatus !== 'active' ||
      !allocCheck.essentialServicesProtected ||
      !allocCheck.noRevenueFkRequired
    ) {
      throw new Error('Allocation SoD / C4 / accountless check failed.');
    }
    console.log(
      `  PASS: ${allocCheck.allocationRef} created without Revenue account/meter FK, self-authorisation blocked (SoD), independently authorised, and essentialServicesProtected=true preserved on suspension.\n`,
    );

    // 4. Debt Relief Workflow: C3 Read-Only ERP Instruction, C5 Separation & Two-Stage SoD
    const debtReliefCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const reg = await tx.db.indigentRegistration.findFirstOrThrow({
        where: {
          municipalityId: tx.tenantId,
          registrationRef: `REG-${demoA.demarcationCode}-2026-7001`,
        },
      });

      const submitted = await benefitsRepo.createDebtReliefApplication(
        tx,
        {
          registrationId: reg.id,
          debtReliefRef: `DR-DEMO-${runTag}`,
          municipalAccountRef: `ACC-${demoA.demarcationCode}-IND-7001`,
          arrearsBalanceAsOfZar: '3200.00',
          requestedWriteOffZar: '3000.00',
          writeOffConditionSummary:
            'Once-off arrears write-off instruction requiring external municipal ERP journal execution (C3).',
          isSynthetic: true,
        },
        'demo-dr-submitter',
      );

      let stage1SodBlocked = false;
      try {
        await benefitsRepo.decideDebtReliefApplication(tx, {
          debtReliefApplicationId: submitted.id,
          outcome: 'approved_for_erp_instruction',
          approvedWriteOffZar: '2800.00',
          decisionNote: 'Attempting invalid self-approval of submitted debt relief.',
          decidedBy: 'demo-dr-submitter',
        });
      } catch (err) {
        stage1SodBlocked = err instanceof IndigentBenefitsSodError;
      }

      const approved = await benefitsRepo.decideDebtReliefApplication(tx, {
        debtReliefApplicationId: submitted.id,
        outcome: 'approved_for_erp_instruction',
        approvedWriteOffZar: '2800.00',
        decisionNote: 'Independent approver authorised R 2 800.00 write-off instruction for external ERP.',
        decidedBy: 'demo-dr-approver',
      });

      let stage2SodBlocked = false;
      try {
        await benefitsRepo.confirmDebtReliefApplied(tx, {
          debtReliefApplicationId: approved.id,
          verifiedAppliedZar: '2800.00',
          erpJournalRef: `ERP-JRN-${runTag}`,
          verificationNote: 'Attempting invalid self-verification by approver.',
          verifiedBy: 'demo-dr-approver',
        });
      } catch (err) {
        stage2SodBlocked = err instanceof IndigentBenefitsSodError;
      }

      const verified = await benefitsRepo.confirmDebtReliefApplied(tx, {
        debtReliefApplicationId: approved.id,
        verifiedAppliedZar: '2750.00',
        erpJournalRef: `ERP-JRN-${runTag}`,
        verificationNote: 'Independent finance verifier confirmed R 2 750.00 ERP journal posting.',
        verifiedBy: 'demo-dr-verifier',
      });

      await auditRepo.append(tx, {
        actor: 'demo-dr-verifier',
        action: 'indigent.sprint10_demo.debt_relief_verified',
        objectType: 'DebtReliefApplication',
        objectId: verified.id,
        correlationId,
        diff: {
          debtReliefRef: verified.debtReliefRef,
          erpJournalRef: verified.erpJournalRef,
          status: verified.status,
        },
      });

      return {
        debtReliefRef: verified.debtReliefRef,
        stage1SodBlocked,
        stage2SodBlocked,
        requiresExternalErpExecution: verified.requiresExternalErpExecution,
        approvedBeforeVerifyWasNull: approved.verifiedAppliedZar === null,
        requested: verified.requestedWriteOffZar.toFixed(2),
        approved: verified.approvedWriteOffZar?.toFixed(2) ?? null,
        verifiedApplied: verified.verifiedAppliedZar?.toFixed(2) ?? null,
        erpJournalRef: verified.erpJournalRef,
      };
    });

    console.log('[Check 4] Debt Relief C3 Read-Only ERP, C5 Monetary Separation & Two-Stage SoD');
    if (
      !debtReliefCheck.stage1SodBlocked ||
      !debtReliefCheck.stage2SodBlocked ||
      !debtReliefCheck.requiresExternalErpExecution ||
      !debtReliefCheck.approvedBeforeVerifyWasNull ||
      debtReliefCheck.verifiedApplied !== '2750.00'
    ) {
      throw new Error('Debt relief C3/C5/two-stage SoD verification failed.');
    }
    console.log(
      `  PASS: ${debtReliefCheck.debtReliefRef} — Requested R ${debtReliefCheck.requested} | Approved R ${String(debtReliefCheck.approved)} | Verified ERP Applied R ${debtReliefCheck.verifiedApplied} (${String(debtReliefCheck.erpJournalRef)}); Stage 1 & Stage 2 SoD blocked self-actions; requiresExternalErpExecution=true.\n`,
    );

    // 5. Forced PostgreSQL RLS Isolation on demo-b
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => {
      const types = await tx.db.benefitType.count();
      const packages = await tx.db.benefitPackage.count();
      const allocations = await tx.db.benefitAllocation.count();
      const debtRelief = await tx.db.debtReliefApplication.count();
      return { types, packages, allocations, debtRelief };
    });
    console.log('[Check 5] Forced PostgreSQL RLS Isolation (demo-b)');
    const leaked =
      demoBCounts.types + demoBCounts.packages + demoBCounts.allocations + demoBCounts.debtRelief;
    if (leaked !== 0) {
      throw new Error(`RLS isolation violation: demo-b saw ${String(leaked)} Sprint 10 rows!`);
    }
    console.log(
      '  PASS: demo-b observed 0 BenefitTypes, 0 BenefitPackages, 0 BenefitAllocations, 0 DebtReliefApplications.\n',
    );

    // 6. SHA-256 Hash-Chained Audit Verification
    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));
    console.log('[Check 6] SHA-256 Hash-Chained Audit Integrity');
    if (!auditChain.valid) {
      throw new Error(`Audit chain verification failed on demo-a: ${String(auditChain.brokenAtId)}`);
    }
    console.log(`  PASS: Audit chain valid across ${String(auditChain.checkedCount)} events.\n`);

    console.log('=== ALL 6 PHASE 4C — SPRINT 10 LIVE CHECKS PASSED ===');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error('Phase 4C — Sprint 10 live demo failed:', err);
  process.exit(1);
});
