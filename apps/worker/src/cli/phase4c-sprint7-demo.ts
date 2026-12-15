/**
 * Phase 4C — Sprint 7 Live Demonstration CLI (M360 Indigent Management & Free Basic Services Assurance):
 * Versioned Indigent Policies & Eligibility Criteria (PostgreSQL btree_gist non-overlap, DB SoD, C9),
 * POPIA-protected Households & Members (explicitly supporting accountless & informal residents and
 * preserving NULL != 0 on undeclared income), Multi-Channel Policy-Pinned Applications,
 * Forced PostgreSQL RLS Isolation, and SHA-256 Hash-Chained Audit Verification.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm indigent:sprint7-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  IndigentFoundationRepository,
  IndigentPolicyC9Error,
  IndigentPolicyOverlapError,
  IndigentPolicySodError,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint7Dataset,
  maskIdentityDisplay,
  maskPersonalName,
  maskResidentialAddress,
  summariseHouseholdComposition,
} from '@m360/indigent-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4c-sprint7-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const correlationId = `demo-p4c-s7-${runTag.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 4C — Sprint 7 (M360 Indigent Policies, Households & Applications) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Tenant B (RLS isolation target): ${demoB.slug} (${demoB.demarcationCode})`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const repo = new IndigentFoundationRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Idempotent Double Import (2 Consecutive Passes -> 0 duplicates on replay)
    const dataset = generateSyntheticIndigentSprint7Dataset(demoA.demarcationCode);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await repo.importSyntheticIndigentSprint7(tx, dataset, 'demo-p4c-s7-cli');
      const counts1 = {
        policies: await tx.db.indigentPolicy.count({ where: { municipalityId: tx.tenantId } }),
        versions: await tx.db.indigentPolicyVersion.count({ where: { municipalityId: tx.tenantId } }),
        criteria: await tx.db.eligibilityCriteria.count({ where: { municipalityId: tx.tenantId } }),
        households: await tx.db.household.count({ where: { municipalityId: tx.tenantId } }),
        members: await tx.db.householdMember.count({ where: { municipalityId: tx.tenantId } }),
        applications: await tx.db.indigentApplication.count({ where: { municipalityId: tx.tenantId } }),
      };

      const pass2 = await repo.importSyntheticIndigentSprint7(tx, dataset, 'demo-p4c-s7-cli');
      const counts2 = {
        policies: await tx.db.indigentPolicy.count({ where: { municipalityId: tx.tenantId } }),
        versions: await tx.db.indigentPolicyVersion.count({ where: { municipalityId: tx.tenantId } }),
        criteria: await tx.db.eligibilityCriteria.count({ where: { municipalityId: tx.tenantId } }),
        households: await tx.db.household.count({ where: { municipalityId: tx.tenantId } }),
        members: await tx.db.householdMember.count({ where: { municipalityId: tx.tenantId } }),
        applications: await tx.db.indigentApplication.count({ where: { municipalityId: tx.tenantId } }),
      };

      return { pass1, pass2, counts1, counts2 };
    });

    console.log('[1/5] Idempotent Sprint 7 Synthetic Import (2 Consecutive Passes)');
    console.log(
      `  - Pass 1: ${importStats.pass1.policiesImported} policies, ${importStats.pass1.policyVersionsImported} versions, ${importStats.pass1.criteriaImported} criteria, ${importStats.pass1.householdsImported} households, ${importStats.pass1.membersImported} members, ${importStats.pass1.applicationsImported} applications`,
    );
    console.log(
      `  - Replay stability (0 duplicates): policies ${importStats.counts1.policies}->${importStats.counts2.policies}, versions ${importStats.counts1.versions}->${importStats.counts2.versions}, criteria ${importStats.counts1.criteria}->${importStats.counts2.criteria}, households ${importStats.counts1.households}->${importStats.counts2.households}, members ${importStats.counts1.members}->${importStats.counts2.members}, apps ${importStats.counts1.applications}->${importStats.counts2.applications}`,
    );
    if (
      importStats.counts1.policies !== importStats.counts2.policies ||
      importStats.counts1.versions !== importStats.counts2.versions ||
      importStats.counts1.criteria !== importStats.counts2.criteria ||
      importStats.counts1.households !== importStats.counts2.households ||
      importStats.counts1.members !== importStats.counts2.members ||
      importStats.counts1.applications !== importStats.counts2.applications
    ) {
      throw new Error('Duplicate Sprint 7 indigent records detected during idempotent replay!');
    }
    console.log('');

    // 2. Policy Governance Invariants: C9, SoD, btree_gist non-overlap, and independent approval
    const govStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const probeCode = `POL-PROBE-${runTag}`;
      const baseCriteria = [
        {
          criteriaCode: 'INC-PROBE',
          category: 'income' as const,
          name: 'Probe Combined Income Threshold',
          description: 'Synthetic governance probe criterion',
          ruleDefinitionJson: { maxMonthlyIncomeZar: '4500.00' },
          isMandatory: true,
          allowAlternativeEvidence: true,
          displayOrder: 1,
        },
      ];

      // 2a. C9 guard: non-demo policy without councilResolutionRef MUST fail
      let c9Blocked = false;
      try {
        await repo.createPolicy(tx, {
          code: `${probeCode}-C9`,
          name: 'Invalid Non-Demo Policy Without Resolution',
          deploymentMode: 'full_management',
          initialVersionTitle: 'Invalid C9 v1',
          effectiveFrom: '2026-07-01',
          effectiveTo: '2027-07-01',
          incomeThresholdZar: '4500.00',
          isDemonstrationPolicy: false,
          councilResolutionRef: null,
          criteria: baseCriteria,
          createdBy: 'demo-maker-1',
          isSynthetic: true,
        });
      } catch (err) {
        if (err instanceof IndigentPolicyC9Error) {
          c9Blocked = true;
        } else {
          throw err;
        }
      }

      // Create valid FY2026/27 policy v1 and approve via independent maker-checker
      const probePolicy = await repo.createPolicy(tx, {
        code: probeCode,
        name: 'Governance Probe Indigent Policy (Demo)',
        deploymentMode: 'full_management',
        initialVersionTitle: 'FY2026/27 Probe v1',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        incomeThresholdZar: '4500.00',
        isDemonstrationPolicy: true,
        criteria: baseCriteria,
        createdBy: 'demo-maker-1',
        isSynthetic: true,
      });
      const v1 = probePolicy.versions[0];
      if (!v1) throw new Error('Probe policy v1 missing.');
      const v1Submitted = await repo.submitPolicyVersion(tx, v1.id, 'demo-maker-1');

      // 2b. SoD guard: self-approval MUST fail
      let sodBlocked = false;
      try {
        await repo.approvePolicyVersion(tx, {
          policyVersionId: v1Submitted.id,
          expectedRowVersion: v1Submitted.rowVersion,
          approvedBy: 'demo-maker-1',
        });
      } catch (err) {
        if (err instanceof IndigentPolicySodError) {
          sodBlocked = true;
        } else {
          throw err;
        }
      }

      // Independent approver approves v1
      const v1Approved = await repo.approvePolicyVersion(tx, {
        policyVersionId: v1Submitted.id,
        expectedRowVersion: v1Submitted.rowVersion,
        approvedBy: 'demo-checker-2',
        approvalNotes: 'Independent maker-checker approval succeeded for FY2026/27.',
      });

      // 2c. Overlapping window v2 (2026-10-01 .. 2027-03-01) MUST fail on approval
      const v2Overlap = await repo.createPolicyVersion(tx, {
        indigentPolicyId: probePolicy.id,
        title: 'Overlapping FY2026/27 Probe v2',
        effectiveFrom: '2026-10-01',
        effectiveTo: '2027-03-01',
        incomeThresholdZar: '4700.00',
        isDemonstrationPolicy: true,
        criteria: baseCriteria,
        createdBy: 'demo-maker-1',
        isSynthetic: true,
      });
      const v2Sub = await repo.submitPolicyVersion(tx, v2Overlap.id, 'demo-maker-1');

      let overlapBlocked = false;
      try {
        await repo.approvePolicyVersion(tx, {
          policyVersionId: v2Sub.id,
          expectedRowVersion: v2Sub.rowVersion,
          approvedBy: 'demo-checker-2',
        });
      } catch (err) {
        if (err instanceof IndigentPolicyOverlapError) {
          overlapBlocked = true;
        } else {
          throw err;
        }
      }

      // 2d. Adjacent FY2027/28 v3 [2027-07-01, 2028-07-01) succeeds cleanly
      const v3Adjacent = await repo.createPolicyVersion(tx, {
        indigentPolicyId: probePolicy.id,
        title: 'Adjacent FY2027/28 Probe v3',
        effectiveFrom: '2027-07-01',
        effectiveTo: '2028-07-01',
        incomeThresholdZar: '4900.00',
        isDemonstrationPolicy: true,
        criteria: baseCriteria,
        createdBy: 'demo-maker-1',
        isSynthetic: true,
      });
      const v3Sub = await repo.submitPolicyVersion(tx, v3Adjacent.id, 'demo-maker-1');
      const v3Approved = await repo.approvePolicyVersion(tx, {
        policyVersionId: v3Sub.id,
        expectedRowVersion: v3Sub.rowVersion,
        approvedBy: 'demo-checker-2',
        approvalNotes: 'Adjacent FY2027/28 revision approved cleanly without date overlap.',
      });

      await auditRepo.append(tx, {
        actor: 'demo-checker-2',
        action: 'indigent.policy_version.demo_verified',
        objectType: 'IndigentPolicyVersion',
        objectId: v3Approved.id,
        correlationId,
        diff: {
          probeCode,
          v1Status: v1Approved.status,
          v3Status: v3Approved.status,
          c9Blocked,
          sodBlocked,
          overlapBlocked,
        },
      });

      // Clean up temporary governance probe rows so seeded demo-a remains spotless
      await tx.db.eligibilityCriteria.deleteMany({
        where: { municipalityId: tx.tenantId, policyVersion: { indigentPolicyId: probePolicy.id } },
      });
      await tx.db.indigentPolicyVersion.deleteMany({
        where: { municipalityId: tx.tenantId, indigentPolicyId: probePolicy.id },
      });
      await tx.db.indigentPolicy.deleteMany({
        where: { municipalityId: tx.tenantId, id: probePolicy.id },
      });

      return { c9Blocked, sodBlocked, overlapBlocked, v1Approved, v3Approved };
    });

    console.log('[2/5] Policy Governance Invariants (C9, SoD, PostgreSQL btree_gist Non-Overlap)');
    console.log(`  - C9 non-demo without councilResolutionRef blocked: ${String(govStats.c9Blocked)}`);
    console.log(`  - SoD self-approval blocked (submittedBy === approvedBy): ${String(govStats.sodBlocked)}`);
    console.log(`  - Overlapping effective dates blocked (btree_gist): ${String(govStats.overlapBlocked)}`);
    console.log(
      `  - Adjacent FY2027/28 independent approval succeeded: v${govStats.v3Approved.versionNumber} status=${govStats.v3Approved.status} (SHA-256 ${govStats.v3Approved.policySnapshotSha256.slice(0, 12)}...)`,
    );
    if (!govStats.c9Blocked || !govStats.sodBlocked || !govStats.overlapBlocked) {
      throw new Error('One or more Policy Governance invariants failed!');
    }
    console.log('');

    // 3. Inclusive Accountless Intake, NULL != 0 Income Preservation & POPIA Masking Verification
    const householdCheck = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const overview = await repo.getOverview(tx);
      const { items: households } = await repo.listHouseholds(tx, { first: 50 });
      const { items: applications } = await repo.listApplications(tx, { first: 50 });
      return { overview, households, applications };
    });

    const hhInformal = householdCheck.households.find((h) => h.householdRef === 'HH-NMA-7002');
    const hhIncomplete = householdCheck.households.find((h) => h.householdRef === 'HH-NMA-7006');
    const appInformal = householdCheck.applications.find((a) => a.household.householdRef === 'HH-NMA-7002');
    const appIncomplete = householdCheck.applications.find((a) => a.household.householdRef === 'HH-NMA-7006');

    if (!hhInformal || !hhIncomplete || !appInformal || !appIncomplete) {
      throw new Error('Expected seeded households HH-NMA-7002 and HH-NMA-7006 and their applications.');
    }

    const undeclaredMember = hhIncomplete.members.find((m) => m.declaredMonthlyIncomeZar === null);
    const incompleteSummary = summariseHouseholdComposition(
      hhIncomplete.members.map((m) => ({
        isMinor: m.isMinor,
        isPensioner: m.isPensioner,
        isDisabled: m.isDisabled,
        receivesSocialGrant: m.receivesSocialGrant,
        declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
      })),
      '4500.00',
    );

    console.log('[3/5] Inclusive Accountless Residents & NULL != 0 Income Preservation');
    console.log(
      `  - Overview: ${householdCheck.overview.totalHouseholds} households (${householdCheck.overview.accountlessHouseholds} without direct municipal account), ${householdCheck.overview.totalApplications} applications (${householdCheck.overview.alternativeEvidenceApplications} alternative evidence)`,
    );
    console.log(
      `  - Informal household ${hhInformal.householdRef}: mode=${hhInformal.accountAssociationMode}, hasMunicipalAccount=${String(appInformal.hasMunicipalAccount)}, alternativeEvidence=${String(appInformal.alternativeEvidenceUsed)}, status=${appInformal.status}`,
    );
    console.log(
      `  - Undeclared income household ${hhIncomplete.householdRef}: member=${undeclaredMember?.memberRef ?? 'MISSING'} declaredMonthlyIncomeZar=null, hasUndeclaredMemberIncome=${String(incompleteSummary.hasUndeclaredMemberIncome)}, appStatus=${appIncomplete.status} (never auto-rejected)`,
    );
    if (
      hhInformal.accountAssociationMode !== 'informal_no_account' ||
      appInformal.hasMunicipalAccount ||
      !undeclaredMember ||
      !incompleteSummary.hasUndeclaredMemberIncome ||
      appIncomplete.status === 'declined'
    ) {
      throw new Error('Accountless or NULL != 0 preservation check failed!');
    }
    console.log('');

    // 4. POPIA Default Masking & Salted SHA-256 ID Hashing Proof
    const sampleMember = hhInformal.members[0];
    const hashMember = hhIncomplete.members.find((m) => m.idNumberHash.length > 0);
    if (!sampleMember || !hashMember) {
      throw new Error('Expected seeded household members for POPIA masking verification.');
    }
    const maskedAddr = maskResidentialAddress(
      hhInformal.primaryAddressDisplay,
      hhInformal.wardCode,
      hhInformal.suburb,
    );
    const maskedName = maskPersonalName(sampleMember.fullNameDisplay);
    const maskedId = maskIdentityDisplay(hashMember.idType, hashMember.idLastFour);
    const validSha256 = /^[a-f0-9]{64}$/.test(hashMember.idNumberHash);

    console.log('[4/5] POPIA Default Masking & Salted SHA-256 Identity Hash');
    console.log(`  - Masked Address: ${maskedAddr}`);
    console.log(`  - Masked Name: ${maskedName}`);
    console.log(`  - Masked ID Display: ${maskedId}`);
    console.log(
      `  - Tenant-salted SHA-256 hash stored (64 hex chars, zero plaintext IDs): ${String(validSha256)} (${hashMember.idNumberHash.slice(0, 12)}...)`,
    );
    if (!maskedAddr.startsWith('[Restricted Address') || !maskedName.includes('****') || !validSha256) {
      throw new Error('POPIA masking or SHA-256 hash verification failed!');
    }
    console.log('');

    // 5. Forced PostgreSQL RLS Isolation (demo-b) + SHA-256 Audit Chain Verification (demo-a)
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => ({
      policies: await tx.db.indigentPolicy.count(),
      versions: await tx.db.indigentPolicyVersion.count(),
      criteria: await tx.db.eligibilityCriteria.count(),
      households: await tx.db.household.count(),
      members: await tx.db.householdMember.count(),
      applications: await tx.db.indigentApplication.count(),
    }));

    const auditVerification = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[5/5] Forced PostgreSQL RLS Isolation & SHA-256 Audit Chain Integrity');
    console.log(
      `  - demo-b RLS counts (must all be 0): policies=${demoBCounts.policies}, versions=${demoBCounts.versions}, criteria=${demoBCounts.criteria}, households=${demoBCounts.households}, members=${demoBCounts.members}, applications=${demoBCounts.applications}`,
    );
    console.log(
      `  - demo-a audit chain valid: ${String(auditVerification.valid)} (${auditVerification.checkedCount} events verified)`,
    );

    if (Object.values(demoBCounts).some((count) => count !== 0) || !auditVerification.valid) {
      throw new Error('Forced RLS isolation or SHA-256 audit chain verification failed!');
    }

    console.log('\nPhase 4C — Sprint 7 live demonstration PASSED ALL CHECKS.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

void main().catch((err: unknown) => {
  console.error('Phase 4C — Sprint 7 demo failed:', err);
  process.exitCode = 1;
});
