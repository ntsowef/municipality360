/**
 * Phase 4C — Sprint 8 Live Demonstration CLI (M360 Indigent Management):
 * Eligibility Assessment, Document Verification (reusing Phase 1 Document),
 * Simulated External Verification (explicitly proving Scenario #16: unavailable
 * external provider NEVER triggers automatic rejection), Field Verification Visits,
 * DB-enforced Segregation of Duties (`elig_assess_sod_chk`), Forced PostgreSQL RLS,
 * and SHA-256 Hash-Chained Audit Verification.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal
 * or government endpoints (AGENTS.md C7, C12).
 * Run with: `pnpm indigent:sprint8-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  IndigentAssessmentRepository,
  IndigentAssessmentSodError,
  IndigentFoundationRepository,
} from '@m360/database';
import {
  generateSyntheticIndigentSprint7Dataset,
  generateSyntheticIndigentSprint8Dataset,
} from '@m360/indigent-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4c-sprint8-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const correlationId = `demo-p4c-s8-${runTag.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 4C — Sprint 8 (Eligibility, Document, Simulated External & Field Verification) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Tenant B (RLS isolation target): ${demoB.slug} (${demoB.demarcationCode})`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const foundationRepo = new IndigentFoundationRepository();
  const assessRepo = new IndigentAssessmentRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Idempotent Double Import (2 Consecutive Passes -> 0 duplicates on replay)
    const s7 = generateSyntheticIndigentSprint7Dataset(demoA.demarcationCode);
    const s8 = generateSyntheticIndigentSprint8Dataset(demoA.demarcationCode);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await foundationRepo.importSyntheticIndigentSprint7(tx, s7, 'demo-p4c-s8-cli');

      const pass1 = await assessRepo.importSyntheticIndigentSprint8(tx, s8, 'demo-p4c-s8-cli');
      const counts1 = {
        incomeDecls: await tx.db.incomeDeclaration.count({ where: { municipalityId: tx.tenantId } }),
        socio: await tx.db.socioeconomicAssessment.count({ where: { municipalityId: tx.tenantId } }),
        elig: await tx.db.eligibilityAssessment.count({ where: { municipalityId: tx.tenantId } }),
        verReqs: await tx.db.verificationRequest.count({ where: { municipalityId: tx.tenantId } }),
        verRes: await tx.db.verificationResult.count({ where: { municipalityId: tx.tenantId } }),
        fieldVisits: await tx.db.fieldVerification.count({ where: { municipalityId: tx.tenantId } }),
      };

      const pass2 = await assessRepo.importSyntheticIndigentSprint8(tx, s8, 'demo-p4c-s8-cli');
      const counts2 = {
        incomeDecls: await tx.db.incomeDeclaration.count({ where: { municipalityId: tx.tenantId } }),
        socio: await tx.db.socioeconomicAssessment.count({ where: { municipalityId: tx.tenantId } }),
        elig: await tx.db.eligibilityAssessment.count({ where: { municipalityId: tx.tenantId } }),
        verReqs: await tx.db.verificationRequest.count({ where: { municipalityId: tx.tenantId } }),
        verRes: await tx.db.verificationResult.count({ where: { municipalityId: tx.tenantId } }),
        fieldVisits: await tx.db.fieldVerification.count({ where: { municipalityId: tx.tenantId } }),
      };

      return { pass1, pass2, counts1, counts2 };
    });

    console.log('[1/5] Idempotent Sprint 8 Synthetic Import (2 Consecutive Passes)');
    console.log(
      `  - Pass 1: ${importStats.pass1.incomeDeclarationsImported} income declarations, ${importStats.pass1.verificationRequestsImported} verifications, ${importStats.pass1.fieldVerificationsImported} field visits, ${importStats.pass1.socioeconomicAssessmentsComputed} socioeconomic profiles, ${importStats.pass1.eligibilityAssessmentsComputed} eligibility assessments`,
    );
    console.log(
      `  - Replay stability (0 duplicates): incomeDecls ${importStats.counts1.incomeDecls}->${importStats.counts2.incomeDecls}, socio ${importStats.counts1.socio}->${importStats.counts2.socio}, elig ${importStats.counts1.elig}->${importStats.counts2.elig}, verReqs ${importStats.counts1.verReqs}->${importStats.counts2.verReqs}, verRes ${importStats.counts1.verRes}->${importStats.counts2.verRes}, fieldVisits ${importStats.counts1.fieldVisits}->${importStats.counts2.fieldVisits}`,
    );
    if (
      importStats.counts1.incomeDecls !== importStats.counts2.incomeDecls ||
      importStats.counts1.socio !== importStats.counts2.socio ||
      importStats.counts1.elig !== importStats.counts2.elig ||
      importStats.counts1.verReqs !== importStats.counts2.verReqs ||
      importStats.counts1.verRes !== importStats.counts2.verRes ||
      importStats.counts1.fieldVisits !== importStats.counts2.fieldVisits
    ) {
      throw new Error('Duplicate Sprint 8 records created during idempotent replay!');
    }
    console.log('');

    // 2. Scenario #16 Proof: Unavailable External Verification NEVER Triggers Automatic Rejection
    const scenario16 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const verReqs = await assessRepo.listVerificationRequests(tx, { limit: 100 });
      const eligList = await assessRepo.listEligibilityAssessments(tx, { limit: 100 });
      const fvList = await assessRepo.listFieldVerifications(tx, { limit: 100 });
      return { verReqs, eligList, fvList };
    });

    const unavailReq = scenario16.verReqs.find((v) => v.requestRef === 'VER-NMA-7002-ID-UNAVAIL');
    const unavailRes = unavailReq?.results[0];
    const elig7002 = scenario16.eligList.find((e) => e.application.applicationRef === 'APP-NMA-2026-7002');
    const fv7002 = scenario16.fvList.find((f) => f.visitRef === 'FV-NMA-2026-7002');

    if (!unavailReq || !unavailRes || !elig7002 || !fv7002) {
      throw new Error(
        'Expected Scenario #16 verification, eligibility assessment, and field visit for APP-NMA-2026-7002.',
      );
    }

    console.log('[2/5] Scenario #16 — External Provider Unavailable Without Automatic Rejection');
    console.log(
      `  - Verification ${unavailReq.requestRef}: provider=${unavailReq.providerType}, simulated=${String(unavailReq.isSimulatedAdapter)}, providerAvailable=${String(unavailRes.providerAvailable)}, outcome=${unavailRes.outcome}, autoRejectionProhibited=${String(unavailRes.autoRejectionProhibited)}`,
    );
    console.log(
      `  - Eligibility ${elig7002.assessmentRef}: hasUnavailableExternalVerification=${String(elig7002.hasUnavailableExternalVerification)}, recommendedOutcome=${elig7002.recommendedOutcome}, appStatus=${elig7002.application.status} (never auto-declined)`,
    );
    console.log(
      `  - Fallback Field Visit ${fv7002.visitRef}: status=${fv7002.status}, residencyConfirmed=${String(fv7002.residencyConfirmed)}, dwellingConfirmed=${String(fv7002.dwellingConfirmed)}`,
    );
    if (
      unavailRes.providerAvailable ||
      unavailRes.outcome !== 'provider_unavailable' ||
      !unavailRes.autoRejectionProhibited ||
      !elig7002.hasUnavailableExternalVerification ||
      elig7002.recommendedOutcome !== 'manual_review_required' ||
      elig7002.application.status === 'declined'
    ) {
      throw new Error('Scenario #16 non-auto-reject assertion failed!');
    }
    console.log('');

    // 3. NULL != 0 & Human-in-the-Loop (C4) Proof across 7001, 7005, 7006
    const elig7001 = scenario16.eligList.find((e) => e.application.applicationRef === 'APP-NMA-2026-7001');
    const elig7005 = scenario16.eligList.find((e) => e.application.applicationRef === 'APP-NMA-2026-7005');
    const elig7006 = scenario16.eligList.find((e) => e.application.applicationRef === 'APP-NMA-2026-7006');
    if (!elig7001 || !elig7005 || !elig7006) {
      throw new Error('Expected assessments for APP-NMA-2026-7001, 7005, and 7006.');
    }

    console.log('[3/5] Exact Decimal Thresholding, NULL != 0 & Human-in-the-Loop Safeguards');
    console.log(
      `  - APP-NMA-2026-7001 (Pensioner couple): income=R ${elig7001.totalAssessedMonthlyIncomeZar?.toFixed(2) ?? 'NULL'} <= R ${elig7001.policyIncomeThresholdZar.toFixed(2)} -> ${elig7001.recommendedOutcome}`,
    );
    console.log(
      `  - APP-NMA-2026-7005 (Above threshold): income=R ${elig7005.totalAssessedMonthlyIncomeZar?.toFixed(2) ?? 'NULL'} > R ${elig7005.policyIncomeThresholdZar.toFixed(2)} -> ${elig7005.recommendedOutcome}, requiresAuthorisedReview=${String(elig7005.requiresAuthorisedReview)}, appStatus=${elig7005.application.status} (no auto-decline)`,
    );
    console.log(
      `  - APP-NMA-2026-7006 (Undeclared co-occupant NULL != 0): hasMissingIncomeData=${String(elig7006.hasMissingIncomeData)} -> ${elig7006.recommendedOutcome}, appStatus=${elig7006.application.status}`,
    );
    if (
      elig7001.recommendedOutcome !== 'meets_criteria_for_review' ||
      elig7005.recommendedOutcome !== 'exceeds_threshold_review' ||
      !elig7005.requiresAuthorisedReview ||
      elig7005.application.status === 'declined' ||
      !elig7006.hasMissingIncomeData ||
      elig7006.recommendedOutcome !== 'insufficient_information'
    ) {
      throw new Error('Eligibility thresholding / NULL != 0 / human-review assertions failed!');
    }
    console.log('');

    // 4. Segregation of Duties (SoD) on Eligibility Review (`elig_assess_sod_chk`)
    const sodProof = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      let selfReviewBlocked = false;
      try {
        await assessRepo.reviewEligibilityAssessment(tx, {
          assessmentId: elig7001.id,
          expectedVersion: elig7001.version,
          reviewedBy: elig7001.assessedBy,
          reviewNote: 'Disallowed self-review attempt',
        });
      } catch (err) {
        if (err instanceof IndigentAssessmentSodError) {
          selfReviewBlocked = true;
        } else {
          throw err;
        }
      }

      const reviewed = await assessRepo.reviewEligibilityAssessment(tx, {
        assessmentId: elig7001.id,
        expectedVersion: elig7001.version,
        reviewedBy: 'independent-indigent-verifier-01',
        reviewNote: 'Independent QA officer verified pension declarations and policy v1 snapshot.',
      });

      await auditRepo.append(tx, {
        actor: 'independent-indigent-verifier-01',
        action: 'indigent.eligibility.demo_reviewed',
        objectType: 'EligibilityAssessment',
        objectId: reviewed.id,
        correlationId,
        diff: {
          assessmentRef: reviewed.assessmentRef,
          assessedBy: reviewed.assessedBy,
          reviewedBy: reviewed.reviewedBy,
          recommendedOutcome: reviewed.recommendedOutcome,
        },
      });

      return { selfReviewBlocked, reviewed };
    });

    console.log('[4/5] Dual-Layer Segregation of Duties on Eligibility Assessment Review');
    console.log(`  - Self-review blocked (assessedBy === reviewedBy): ${String(sodProof.selfReviewBlocked)}`);
    console.log(
      `  - Independent verifier succeeded: ${sodProof.reviewed.assessmentRef} reviewedBy=${sodProof.reviewed.reviewedBy ?? 'none'}`,
    );
    if (!sodProof.selfReviewBlocked || !sodProof.reviewed.reviewedBy) {
      throw new Error('Eligibility SoD verification failed!');
    }
    console.log('');

    // 5. Forced PostgreSQL RLS Isolation (demo-b) + SHA-256 Audit Chain Integrity (demo-a)
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => ({
      incomeDecls: await tx.db.incomeDeclaration.count(),
      socio: await tx.db.socioeconomicAssessment.count(),
      elig: await tx.db.eligibilityAssessment.count(),
      verReqs: await tx.db.verificationRequest.count(),
      verRes: await tx.db.verificationResult.count(),
      fieldVisits: await tx.db.fieldVerification.count(),
    }));

    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[5/5] Forced PostgreSQL RLS Isolation & SHA-256 Audit Chain Integrity');
    console.log(
      `  - demo-b RLS counts (must all be 0): incomeDecls=${demoBCounts.incomeDecls}, socio=${demoBCounts.socio}, elig=${demoBCounts.elig}, verReqs=${demoBCounts.verReqs}, verRes=${demoBCounts.verRes}, fieldVisits=${demoBCounts.fieldVisits}`,
    );
    console.log(
      `  - demo-a audit chain valid: ${String(auditChain.valid)} (${auditChain.checkedCount} events verified)`,
    );

    if (Object.values(demoBCounts).some((c) => c !== 0) || !auditChain.valid) {
      throw new Error('Forced RLS isolation or SHA-256 audit chain verification failed!');
    }

    console.log('\nPhase 4C — Sprint 8 live demonstration PASSED ALL CHECKS.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

void main().catch((err: unknown) => {
  console.error('Phase 4C — Sprint 8 demo failed:', err);
  process.exitCode = 1;
});
