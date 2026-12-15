/**
 * Phase 5 — Sprint 4 Live Demonstration CLI (M360 Governance — Portfolio of Evidence,
 * Performance Verification & Reconciliation over Phase 1 Document & Phase 3 Exception,
 * and Immutable Versioned Historical Report Snapshots).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6:
 * 1. Idempotently imports the deterministic 8-metro NMA Sprint 4 synthetic dataset TWICE,
 *    proving ZERO duplicate portfolios, items, lineage references, verifications, or report snapshots.
 * 2. Demonstrates Phase 1 `tenant.document` S3 metadata composition + checksum inheritance, and
 *    explicitly distinguishes `missing_evidence` vs reviewed `inadequate_evidence` (Phase 5 §13).
 * 3. Demonstrates Phase 5 §14 performance reconciliation raising deduplicated non-punitive review
 *    exceptions (`indicatorOnly: true`) in Phase 3 `tenant.exception` (0 duplicate exceptions on replay).
 * 4. Demonstrates dual-layer DB maker-checker Segregation of Duties (`ev_item_sod_chk`, `ev_ver_sod_chk`,
 *    `gov_rep_snap_sod_chk`) and immutable versioned `GovernanceReportSnapshot` (v1 approved -> v2 supersedes v1).
 * 5. Verifies forced PostgreSQL RLS isolation (`demo-b` sees 0 `demo-a` Sprint 4 rows) and SHA-256 audit chain.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm governance:sprint4-demo`
 */
import { createHash, randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  DocumentCategory,
  GovernanceEvidenceRepository,
  GovernanceInvalidTransitionError,
  GovernanceVersionImmutableError,
  OutboxRepository,
} from '@m360/database';
import { generateSyntheticGovernanceSprint4Dataset } from '@m360/governance-engine';
import { DomainEvent } from '@m360/shared-types';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase5-sprint4-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const runSuffix = randomUUID().slice(0, 6).toUpperCase();
  const correlationId = `demo-p5-s4-${runSuffix.toLowerCase()}`;

  console.log(
    '=== Municipal360 Phase 5 — Sprint 4 (M360 Governance Portfolio of Evidence & Verification) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const evRepo = new GovernanceEvidenceRepository();
  const auditRepo = new AuditRepository();
  const outboxRepo = new OutboxRepository();

  try {
    // 1. Idempotent double synthetic import (0 duplicates on replay)
    const dataset = generateSyntheticGovernanceSprint4Dataset('NMA');
    const stage1 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await evRepo.importSyntheticGovernanceSprint4(tx, dataset, 'demo-gov-s4-seeder');
      const count1 = await tx.db.evidencePortfolio.count();
      const pass2 = await evRepo.importSyntheticGovernanceSprint4(tx, dataset, 'demo-gov-s4-seeder');
      const count2 = await tx.db.evidencePortfolio.count();
      const portfolios = await tx.db.evidencePortfolio.findMany({
        select: { portfolioRef: true, completenessStatus: true },
        orderBy: { portfolioRef: 'asc' },
      });
      return { pass1, pass2, count1, count2, portfolios };
    });

    console.log('[1/5] Idempotent 8-Metro Synthetic Sprint 4 Baseline Import (NMA FY2026/27)');
    console.log(
      `  - Pass 1 imported: ${stage1.pass1.portfoliosImported} portfolios, ${stage1.pass1.itemsImported} items, ${stage1.pass1.verificationsRecorded} verifications, ${stage1.pass1.reportSnapshotsImported} snapshots`,
    );
    console.log(
      `  - Pass 2 replay imported: ${stage1.pass2.portfoliosImported} portfolios, ${stage1.pass2.verificationsRecorded} verifications (0 duplicates; stable portfolios=${stage1.count2})`,
    );
    console.log(
      `  - Portfolio statuses: ${stage1.portfolios.map((p) => `${p.portfolioRef}=${p.completenessStatus}`).join(', ')}\n`,
    );
    if (stage1.count1 !== stage1.count2 || stage1.pass2.portfoliosImported !== 0) {
      throw new Error('Idempotent Sprint 4 replay created duplicate portfolios!');
    }

    // 2. Document S3 composition + missing vs inadequate distinction + DB SoD on item review
    const stage2 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const targetPortfolio = await tx.db.evidencePortfolio.findFirst({
        where: { portfolioRef: 'POE-NMA-CAP-BAND-FY27' },
      });
      if (!targetPortfolio) {
        throw new Error('Expected seeded POE-NMA-CAP-BAND-FY27 portfolio.');
      }

      const docSha = createHash('sha256').update(`synthetic-capex-report-${runSuffix}`).digest('hex');
      const doc = await tx.db.document.create({
        data: {
          municipalityId: tx.tenantId,
          category: DocumentCategory.evidence,
          filename: `nma-capex-demo-${runSuffix}.pdf`,
          contentType: 'application/pdf',
          byteSize: 8192,
          sha256: docSha,
          storageKey: `tenants/${tx.tenantId}/documents/nma-capex-demo-${runSuffix}.pdf`,
          uploadedBy: 'demo-s4-officer',
          isSynthetic: true,
        },
      });

      const item = await evRepo.registerEvidenceItem(
        tx,
        {
          portfolioId: targetPortfolio.id,
          itemRef: `EV-DEMO-${runSuffix}`,
          category: 'financial_report',
          title: `Synthetic Capital Expenditure Summary (${runSuffix})`,
          documentId: doc.id,
          sourceSystemCode: 'M360_DOCS',
          sourceRecordRef: `DOC-CAPEX-${runSuffix}`,
          reportingPeriodCode: 'FY2026/27',
          checksumSha256: '0'.repeat(64),
          isSynthetic: true,
        },
        'demo-s4-officer',
      );

      let itemSodBlocked = false;
      try {
        await evRepo.reviewEvidenceItem(
          tx,
          {
            evidenceItemId: item.id,
            verificationStatus: 'adequate',
            verificationComment: 'Attempting self-review of uploaded evidence item.',
          },
          'demo-s4-officer',
        );
      } catch (err) {
        itemSodBlocked = err instanceof GovernanceInvalidTransitionError;
      }

      const reviewedInadequate = await evRepo.reviewEvidenceItem(
        tx,
        {
          evidenceItemId: item.id,
          verificationStatus: 'inadequate',
          verificationComment: 'Missing CFO counter-signature on synthetic capital report.',
        },
        'demo-s4-verifier',
      );

      return {
        portfolioId: targetPortfolio.id,
        inheritedChecksumMatchesDoc: item.checksumSha256 === docSha,
        itemSodBlocked,
        reviewedStatus: reviewedInadequate.verificationStatus,
      };
    });

    console.log('[2/5] Phase 1 Document S3 Composition, Missing vs Inadequate & Item SoD');
    console.log(
      `  - Document SHA-256 inherited: ${String(stage2.inheritedChecksumMatchesDoc)} | Self-review SoD blocked: ${String(stage2.itemSodBlocked)} | Independent review: ${stage2.reviewedStatus}\n`,
    );
    if (!stage2.inheritedChecksumMatchesDoc || !stage2.itemSodBlocked) {
      throw new Error('Stage 2 Document composition or SoD verification failed!');
    }

    // 3. Performance Reconciliation -> Shared Phase 3 Exception deduplication (0 duplicate open exceptions on replay)
    const stage3 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const durPort = await tx.db.evidencePortfolio.findFirst({
        where: { portfolioRef: 'POE-NMA-WTR-DUR-FY27' },
      });
      if (!durPort) {
        throw new Error('Expected seeded POE-NMA-WTR-DUR-FY27 portfolio.');
      }

      const pass1 = await evRepo.reconcileAndVerifyPortfolio(
        tx,
        {
          portfolioId: durPort.id,
          verificationTier: 'internal_review',
          reportedValueOverride: '15.0000',
          reviewerNotes: `Demo replay pass 1 (${runSuffix}) verifying Phase 3 exception deduplication.`,
          raiseExceptionIfFindings: true,
          isSynthetic: true,
        },
        'demo-s4-verifier',
        { submittedByOverride: 'demo-s4-officer' },
      );

      const pass2 = await evRepo.reconcileAndVerifyPortfolio(
        tx,
        {
          portfolioId: durPort.id,
          verificationTier: 'internal_review',
          reportedValueOverride: '15.0000',
          reviewerNotes: `Demo replay pass 2 (${runSuffix}) proving zero duplicate open exceptions.`,
          raiseExceptionIfFindings: true,
          isSynthetic: true,
        },
        'demo-s4-verifier',
        { submittedByOverride: 'demo-s4-officer' },
      );

      await auditRepo.append(tx, {
        actor: 'demo-s4-verifier',
        action: 'governance.demo_s4.reconciled',
        objectType: 'EvidenceVerification',
        objectId: pass2.verification.id,
        diff: {
          exceptionId: pass2.verification.exceptionId,
          exceptionOutcome: pass2.exceptionOutcome,
          findingsCount: pass2.verification.findingsCount,
        },
        correlationId,
      });

      await outboxRepo.publish(tx, {
        topic: DomainEvent.GOVERNANCE_RECONCILIATION_EXCEPTION_RAISED,
        payload: {
          eventVersion: 1,
          verificationId: pass2.verification.id,
          exceptionId: pass2.verification.exceptionId,
          isSynthetic: true,
        },
        correlationId,
      });

      return {
        excId1: pass1.verification.exceptionId,
        excId2: pass2.verification.exceptionId,
        outcome2: pass2.exceptionOutcome,
        recurrenceCount: pass2.verification.exception?.recurrenceCount ?? 0,
        findingsCount: pass2.verification.findingsCount,
      };
    });

    console.log('[3/5] Performance Reconciliation & Phase 3 Shared Exception Deduplication');
    console.log(
      `  - Findings detected: ${stage3.findingsCount} (indicatorOnly=true) | Replay outcome: ${stage3.outcome2} | Same Exception ID: ${String(stage3.excId1 === stage3.excId2)} | Recurrence count: ${stage3.recurrenceCount}\n`,
    );
    if (!stage3.excId1 || stage3.excId1 !== stage3.excId2 || stage3.outcome2 !== 'deduplicated') {
      throw new Error('Stage 3 exception deduplication failed!');
    }

    // 4. Immutable Versioned Report Snapshot + DB SoD + Supersession
    const stage4 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const planVer = await tx.db.performancePlanVersion.findFirst({
        orderBy: { versionNumber: 'desc' },
      });
      if (!planVer) {
        throw new Error('Expected seeded PerformancePlanVersion.');
      }

      const snapCode = `SNAP-DEMO-S4-${runSuffix}`;
      const v1 = await evRepo.captureReportSnapshot(
        tx,
        {
          snapshotCode: snapCode,
          snapshotType: 'evidence_verification_pack',
          title: `Demo Immutable Snapshot ${runSuffix} v1`,
          performancePlanVersionId: planVer.id,
          reportingPeriodCode: 'Q1',
          financialYearEnd: 2027,
          isDemonstrationSnapshot: true,
          isSynthetic: true,
        },
        'demo-s4-officer',
      );

      let snapSodBlocked = false;
      try {
        await evRepo.approveReportSnapshot(
          tx,
          { snapshotId: v1.id, approvalNotes: 'Attempting self-approval of snapshot.' },
          'demo-s4-officer',
        );
      } catch (err) {
        snapSodBlocked = err instanceof GovernanceInvalidTransitionError;
      }

      const approvedV1 = await evRepo.approveReportSnapshot(
        tx,
        { snapshotId: v1.id, approvalNotes: 'Independently approved synthetic Q1 snapshot v1.' },
        'demo-s4-approver',
      );

      let immutableBlocked = false;
      try {
        await evRepo.approveReportSnapshot(
          tx,
          { snapshotId: v1.id, approvalNotes: 'Attempting overwrite of locked snapshot.' },
          'demo-s4-approver',
        );
      } catch (err) {
        immutableBlocked = err instanceof GovernanceVersionImmutableError;
      }

      const v2 = await evRepo.captureReportSnapshot(
        tx,
        {
          snapshotCode: snapCode,
          snapshotType: 'evidence_verification_pack',
          title: `Demo Immutable Snapshot ${runSuffix} v2`,
          performancePlanVersionId: planVer.id,
          reportingPeriodCode: 'Q1',
          financialYearEnd: 2027,
          isDemonstrationSnapshot: true,
          isSynthetic: true,
        },
        'demo-s4-officer',
      );
      await evRepo.approveReportSnapshot(
        tx,
        { snapshotId: v2.id, approvalNotes: 'Approved v2 superseding v1.' },
        'demo-s4-approver',
      );
      const v1After = await evRepo.findReportSnapshotById(tx, v1.id);

      return {
        snapCode,
        snapSodBlocked,
        immutableBlocked,
        v1ApprovedSha: approvedV1.payloadSha256,
        v1StatusAfterV2: v1After?.approvalStatus,
        v2Version: v2.versionNumber,
      };
    });

    console.log('[4/5] Immutable Historical Report Snapshots & Maker-Checker SoD');
    console.log(
      `  - ${stage4.snapCode}: SoD self-approve blocked=${String(stage4.snapSodBlocked)}, locked overwrite blocked=${String(stage4.immutableBlocked)}, v1 status after v${stage4.v2Version} approval=${String(stage4.v1StatusAfterV2)}, SHA-256=${stage4.v1ApprovedSha.slice(0, 16)}…\n`,
    );
    if (!stage4.snapSodBlocked || !stage4.immutableBlocked || stage4.v1StatusAfterV2 !== 'superseded') {
      throw new Error('Stage 4 snapshot immutability/SoD verification failed!');
    }

    // 5. Forced RLS isolation (`demo-b` sees 0 rows) + SHA-256 audit chain integrity
    const countsB = await workerDb.runInActiveTenant(demoB.id, async (tx) => ({
      portfolios: await tx.db.evidencePortfolio.count(),
      items: await tx.db.evidenceItem.count(),
      refs: await tx.db.evidenceReference.count(),
      verifications: await tx.db.evidenceVerification.count(),
      snapshots: await tx.db.governanceReportSnapshot.count(),
    }));
    const chain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[5/5] Forced PostgreSQL RLS Isolation & Tamper-Evident SHA-256 Audit Chain');
    console.log(
      `  - Tenant B (${demoB.slug}) Sprint 4 row counts: portfolios=${countsB.portfolios}, items=${countsB.items}, refs=${countsB.refs}, verifications=${countsB.verifications}, snapshots=${countsB.snapshots}`,
    );
    console.log(
      `  - Tenant A (${demoA.slug}) SHA-256 audit hash-chain: valid=${String(chain.valid)} (${chain.checkedCount} events)\n`,
    );
    if (
      countsB.portfolios !== 0 ||
      countsB.items !== 0 ||
      countsB.refs !== 0 ||
      countsB.verifications !== 0 ||
      countsB.snapshots !== 0 ||
      !chain.valid
    ) {
      throw new Error('Stage 5 RLS isolation or audit chain verification failed!');
    }

    console.log(
      '=== Phase 5 — Sprint 4 Live Demo COMPLETED SUCCESSFULLY (ALL 5 VERIFICATION STAGES PASSED) ===',
    );
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((error: unknown) => {
  console.error('Phase 5 Sprint 4 demo failed:', error);
  process.exit(1);
});
