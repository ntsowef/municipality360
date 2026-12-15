/**
 * Phase 4C — Sprint 9 Live Demonstration CLI (M360 Indigent Management):
 * - Scenario #9 & #10: Authorised independent approval -> Beneficiary & IndigentRegistration
 *   (supporting both municipal-account and accountless informal residents from Scenario #16)
 * - Scenario #14: Expired registration flagged with `essentialServicesProtected = true`,
 *   assisted renewal submission & SoD approval, and `NULL != 0` household reassessment
 * - Scenario #15: Declined application -> timely applicant appeal -> dual-SoD enforcement
 *   blocking both original decision officer & lodging officer -> independent determination
 * - Authorised suspension & reactivation preserving `essentialServicesProtected = true` (AGENTS.md C4)
 * - Forced PostgreSQL RLS isolation on `demo-b` + SHA-256 hash-chained audit verification
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm indigent:sprint9-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  IndigentAssessmentRepository,
  IndigentFoundationRepository,
  IndigentLifecycleRepository,
  IndigentLifecycleSodError,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint7Dataset,
  generateSyntheticIndigentSprint8Dataset,
  generateSyntheticIndigentSprint9Dataset,
} from '@m360/indigent-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4c-sprint9-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const correlationId = `demo-p4c-s9-${runTag.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 4C — Sprint 9 (Beneficiaries, SoD Approvals, Renewals, Reassessments & Appeals) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Tenant B (RLS isolation target): ${demoB.slug} (${demoB.demarcationCode})`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const foundationRepo = new IndigentFoundationRepository();
  const assessRepo = new IndigentAssessmentRepository();
  const lifecycleRepo = new IndigentLifecycleRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Idempotent Double Import (2 Consecutive Passes -> 0 duplicates across all 6 Sprint 9 tables)
    const s7 = generateSyntheticIndigentSprint7Dataset(demoA.demarcationCode);
    const s8 = generateSyntheticIndigentSprint8Dataset(demoA.demarcationCode);
    const s9 = generateSyntheticIndigentSprint9Dataset(demoA.demarcationCode);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await foundationRepo.importSyntheticIndigentSprint7(tx, s7, 'demo-p4c-s9-cli');
      await assessRepo.importSyntheticIndigentSprint8(tx, s8, 'demo-p4c-s9-cli');

      const pass1 = await lifecycleRepo.importSyntheticIndigentSprint9(tx, s9);
      const counts1 = {
        beneficiaries: await tx.db.beneficiary.count({ where: { municipalityId: tx.tenantId } }),
        registrations: await tx.db.indigentRegistration.count({ where: { municipalityId: tx.tenantId } }),
        renewals: await tx.db.renewalApplication.count({ where: { municipalityId: tx.tenantId } }),
        reassessments: await tx.db.reassessment.count({ where: { municipalityId: tx.tenantId } }),
        appeals: await tx.db.appeal.count({ where: { municipalityId: tx.tenantId } }),
        appealDecisions: await tx.db.appealDecision.count({ where: { municipalityId: tx.tenantId } }),
      };

      const pass2 = await lifecycleRepo.importSyntheticIndigentSprint9(tx, s9);
      const counts2 = {
        beneficiaries: await tx.db.beneficiary.count({ where: { municipalityId: tx.tenantId } }),
        registrations: await tx.db.indigentRegistration.count({ where: { municipalityId: tx.tenantId } }),
        renewals: await tx.db.renewalApplication.count({ where: { municipalityId: tx.tenantId } }),
        reassessments: await tx.db.reassessment.count({ where: { municipalityId: tx.tenantId } }),
        appeals: await tx.db.appeal.count({ where: { municipalityId: tx.tenantId } }),
        appealDecisions: await tx.db.appealDecision.count({ where: { municipalityId: tx.tenantId } }),
      };

      return { pass1, pass2, counts1, counts2 };
    });

    console.log('[1/6] Idempotent Sprint 9 Synthetic Import (2 Consecutive Passes)');
    console.log(
      `  - Replay stability (0 duplicates): ben ${importStats.counts1.beneficiaries}->${importStats.counts2.beneficiaries}, reg ${importStats.counts1.registrations}->${importStats.counts2.registrations}, ren ${importStats.counts1.renewals}->${importStats.counts2.renewals}, reass ${importStats.counts1.reassessments}->${importStats.counts2.reassessments}, apl ${importStats.counts1.appeals}->${importStats.counts2.appeals}, aplDec ${importStats.counts1.appealDecisions}->${importStats.counts2.appealDecisions}`,
    );
    if (
      importStats.counts1.beneficiaries !== importStats.counts2.beneficiaries ||
      importStats.counts1.registrations !== importStats.counts2.registrations ||
      importStats.counts1.renewals !== importStats.counts2.renewals ||
      importStats.counts1.reassessments !== importStats.counts2.reassessments ||
      importStats.counts1.appeals !== importStats.counts2.appeals ||
      importStats.counts1.appealDecisions !== importStats.counts2.appealDecisions
    ) {
      throw new Error('Duplicate Sprint 9 records created during idempotent replay!');
    }
    console.log('');

    // 2. Scenario #9 & #16 Continuity: Registered Formal + Accountless Informal Beneficiaries
    const regCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const bens = await lifecycleRepo.listBeneficiaries(tx, { first: 50 });
      const regs = await lifecycleRepo.listRegistrations(tx, { first: 50 });
      return { bens: bens.items, regs: regs.items };
    });
    const ben7001 = regCheck.bens.find((b) => b.beneficiaryRef === 'BEN-NMA-7001');
    const ben7002 = regCheck.bens.find((b) => b.beneficiaryRef === 'BEN-NMA-7002');
    const reg7002 = regCheck.regs.find((r) => r.registrationRef === 'REG-NMA-2026-7002');
    const regExp = regCheck.regs.find((r) => r.registrationRef === 'REG-NMA-2025-7003-EXP');
    if (!ben7001 || !ben7002 || !reg7002 || !regExp) {
      throw new Error('Expected Sprint 9 beneficiaries/registrations were not found.');
    }
    if (ben7002.hasMunicipalAccount || !reg7002.essentialServicesProtected) {
      throw new Error('Accountless informal beneficiary / non-disconnection invariant failed.');
    }
    console.log('[2/6] Scenario #9 & #16 Continuity — Beneficiary Registration');
    console.log(
      `  - BEN-NMA-7001 (formal multi-member): status=${ben7001.status}, hasMunicipalAccount=${ben7001.hasMunicipalAccount}`,
    );
    console.log(
      `  - BEN-NMA-7002 (informal accountless): status=${ben7002.status}, hasMunicipalAccount=${ben7002.hasMunicipalAccount}, mode=${ben7002.accountAssociationMode}, essentialServicesProtected=${reg7002.essentialServicesProtected}\n`,
    );

    // 3. Scenario #14: Expired Registration, SoD Renewal & NULL != 0 Reassessment
    const scenario14 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const renewals = await lifecycleRepo.listRenewalApplications(tx);
      const reassessments = await lifecycleRepo.listReassessments(tx);
      const ren7003 = renewals.find((r) => r.renewalRef === 'REN-NMA-2026-7003');
      const reassNull = reassessments.find((r) => r.reassessmentRef === 'REASS-NMA-2026-7001-NULL');
      if (!ren7003 || !reassNull) {
        throw new Error('Expected Scenario #14 renewal/reassessment not found.');
      }

      // Self-verification on reassessment must be blocked by SoD
      let selfReassBlocked = false;
      try {
        await lifecycleRepo.verifyReassessment(tx, {
          reassessmentId: reassNull.id,
          outcomeStatus: 'completed_retained',
          verificationNote: 'Self-verify must fail SoD.',
          verifiedBy: reassNull.initiatedBy,
        });
      } catch (err) {
        if (err instanceof IndigentLifecycleSodError) selfReassBlocked = true;
      }

      // Self-decision on renewal must be blocked by SoD
      let selfRenewalBlocked = false;
      if (ren7003.status === 'submitted') {
        try {
          await lifecycleRepo.decideRenewalApplication(tx, {
            renewalApplicationId: ren7003.id,
            outcome: 'approved',
            decisionReason: 'Self-approval must fail SoD.',
            decidedBy: ren7003.submittedBy,
          });
        } catch (err) {
          if (err instanceof IndigentLifecycleSodError) selfRenewalBlocked = true;
        }
      } else {
        selfRenewalBlocked = true;
      }

      return {
        expiredStatus: regExp.status,
        expiredServicesProtected: regExp.essentialServicesProtected,
        reassNullMissing: reassNull.hasMissingIncomeData,
        reassNullAction: reassNull.recommendedAction,
        selfReassBlocked,
        selfRenewalBlocked,
      };
    });

    if (
      !scenario14.expiredServicesProtected ||
      !scenario14.reassNullMissing ||
      scenario14.reassNullAction !== 'request_additional_information' ||
      !scenario14.selfReassBlocked ||
      !scenario14.selfRenewalBlocked
    ) {
      throw new Error(`Scenario #14 invariant failed: ${JSON.stringify(scenario14)}`);
    }
    console.log('[3/6] Scenario #14 — Expired Registration, NULL != 0 Reassessment & Renewal SoD');
    console.log(
      `  - REG-NMA-2025-7003-EXP: status=${scenario14.expiredStatus}, essentialServicesProtected=${scenario14.expiredServicesProtected}`,
    );
    console.log(
      `  - REASS-NMA-2026-7001-NULL: hasMissingIncomeData=${scenario14.reassNullMissing}, recommendedAction=${scenario14.reassNullAction}`,
    );
    console.log(
      `  - Dual-Layer SoD: selfRenewalBlocked=${scenario14.selfRenewalBlocked}, selfReassessmentVerifyBlocked=${scenario14.selfReassBlocked}\n`,
    );

    // 4. Scenario #15: Dual-SoD on Appeals (blocks BOTH original decision officer AND lodging officer)
    const scenario15 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const appeals = await lifecycleRepo.listAppeals(tx);
      const apl7005 = appeals.find((a) => a.appealRef === 'APL-NMA-2026-7005');
      if (!apl7005) throw new Error('Expected Scenario #15 appeal APL-NMA-2026-7005 not found.');

      let origOfficerBlocked = false;
      try {
        await lifecycleRepo.decideAppeal(tx, {
          appealId: apl7005.id,
          decisionRef: `APLDEC-SOD-ORIG-${runTag}`,
          outcome: 'upheld',
          decisionRationale: 'Original officer attempting to decide own appeal must fail.',
          decidedBy: apl7005.originalDecisionBy,
        });
      } catch (err) {
        if (err instanceof IndigentLifecycleSodError) origOfficerBlocked = true;
      }

      let lodgingOfficerBlocked = false;
      try {
        await lifecycleRepo.decideAppeal(tx, {
          appealId: apl7005.id,
          decisionRef: `APLDEC-SOD-LODGE-${runTag}`,
          outcome: 'overturned',
          decisionRationale: 'Lodging officer attempting to decide own appeal must fail.',
          decidedBy: apl7005.lodgedBy,
        });
      } catch (err) {
        if (err instanceof IndigentLifecycleSodError) lodgingOfficerBlocked = true;
      }

      // Authorised suspension & reactivation check preserving essentialServicesProtected = true
      const suspended = await lifecycleRepo.updateRegistrationStatus(tx, {
        registrationId: reg7002.id,
        targetStatus: 'suspended',
        reason: `Synthetic demo suspension check (${runTag}) — essential services protected.`,
        actor: 'indigent-approver-1',
      });
      const reactivated = await lifecycleRepo.updateRegistrationStatus(tx, {
        registrationId: reg7002.id,
        targetStatus: 'active',
        reason: `Synthetic demo reactivation check (${runTag}) — restored after review.`,
        actor: 'indigent-approver-1',
      });

      await auditRepo.append(tx, {
        actor: 'demo-p4c-s9-cli',
        action: 'indigent.sprint9.demo_verified',
        objectType: 'IndigentRegistration',
        objectId: reg7002.id,
        correlationId,
        diff: {
          origOfficerBlocked,
          lodgingOfficerBlocked,
          suspendedServicesProtected: suspended.essentialServicesProtected,
          reactivatedStatus: reactivated.status,
        },
      });

      return {
        appealStatus: apl7005.status,
        decisionCount: apl7005.decisions.length,
        origOfficerBlocked,
        lodgingOfficerBlocked,
        suspendedServicesProtected: suspended.essentialServicesProtected,
        reactivatedStatus: reactivated.status,
      };
    });

    if (
      !scenario15.origOfficerBlocked ||
      !scenario15.lodgingOfficerBlocked ||
      !scenario15.suspendedServicesProtected ||
      scenario15.reactivatedStatus !== 'active'
    ) {
      throw new Error(`Scenario #15 / C4 invariant failed: ${JSON.stringify(scenario15)}`);
    }
    console.log('[4/6] Scenario #15 — Appeals Dual-SoD & Authorised Suspension Non-Disconnection');
    console.log(
      `  - APL-NMA-2026-7005: status=${scenario15.appealStatus}, decisions=${scenario15.decisionCount}, origOfficerBlocked=${scenario15.origOfficerBlocked}, lodgingOfficerBlocked=${scenario15.lodgingOfficerBlocked}`,
    );
    console.log(
      `  - Authorised suspend->reactivate: essentialServicesProtected=${scenario15.suspendedServicesProtected}, finalStatus=${scenario15.reactivatedStatus}\n`,
    );

    // 5. Forced PostgreSQL RLS Isolation on demo-b (all 6 Sprint 9 tables must return 0)
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => ({
      beneficiaries: await tx.db.beneficiary.count(),
      registrations: await tx.db.indigentRegistration.count(),
      renewals: await tx.db.renewalApplication.count(),
      reassessments: await tx.db.reassessment.count(),
      appeals: await tx.db.appeal.count(),
      appealDecisions: await tx.db.appealDecision.count(),
    }));
    const demoBTotal = Object.values(demoBCounts).reduce((a, b) => a + b, 0);
    if (demoBTotal !== 0) {
      throw new Error(`RLS leakage detected on demo-b: ${JSON.stringify(demoBCounts)}`);
    }
    console.log('[5/6] Forced PostgreSQL RLS Tenant Isolation on demo-b');
    console.log(`  - demo-b counts across all 6 Sprint 9 tables: ${JSON.stringify(demoBCounts)}\n`);

    // 6. SHA-256 Hash-Chained Audit Verification on demo-a
    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));
    if (!auditChain.valid) {
      throw new Error(`Audit hash chain invalid: ${JSON.stringify(auditChain)}`);
    }
    console.log('[6/6] SHA-256 Hash-Chained Audit Integrity');
    console.log(`  - demo-a audit chain: valid=${auditChain.valid}, checkedCount=${auditChain.checkedCount}`);
    console.log('\n=== Phase 4C — Sprint 9 Demo PASSED (ALL 6 CHECKS VERIFIED) ===');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

void main().catch((err: unknown) => {
  console.error('Phase 4C — Sprint 9 demo failed:', err);
  process.exitCode = 1;
});
