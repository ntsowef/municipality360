/**
 * Phase 4B — Sprint 6 Live Demonstration CLI (Completing Phase 4B — M360 Service Delivery Assurance):
 * Ward/Regional/Departmental/Contractor Performance, Independent Resolution Verification & Completion
 * Evidence (DB-enforced SoD), Repeat Infrastructure Failure Clustering, Zero-PII Citizen Feedback,
 * Small-Count Suppressed GIS Intelligence, Executive Service Delivery Control Tower, and OWASP-safe
 * 5-Sheet XLSX Executive Report Pack.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm service:sprint6-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  ServiceAssuranceRepository,
  ServiceControlTowerRepository,
  ServiceDeliveryRepository,
  ServiceEvidenceRequiredError,
  ServiceVerificationSodError,
} from '@m360/database';
import {
  generateSyntheticServiceDataset,
  generateSyntheticServiceSprint6Dataset,
  generateSyntheticServiceWorkOrders,
} from '@m360/service-engine';
import { DateTime } from 'luxon';

import { loadWorkerConfig } from '../config/worker-config.js';
import { buildAttributedXlsxBuffer } from '../services/research-export.service.js';
import { SERVICE_ASSURANCE_ATTRIBUTION, ServiceReportService } from '../services/service-report.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4b-sprint6-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const correlationId = `demo-p4b-s6-${randomUUID().slice(0, 8)}`;
  const asOfIso = '2026-11-15T10:00:00.000Z';

  console.log(
    '=== Municipal360 Phase 4B — Sprint 6 (Service Delivery Control Tower, Verification, GIS & Reports) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const deliveryRepo = new ServiceDeliveryRepository();
  const assuranceRepo = new ServiceAssuranceRepository();
  const ctRepo = new ServiceControlTowerRepository();
  const auditRepo = new AuditRepository();
  const reportService = new ServiceReportService(workerDb);

  try {
    // 1. Idempotent Double Import of Sprint 4 + Sprint 5 + Sprint 6 synthetic datasets
    const s4 = generateSyntheticServiceDataset('NMA', asOfIso);
    const s5 = generateSyntheticServiceWorkOrders('NMA', asOfIso);
    const s6 = generateSyntheticServiceSprint6Dataset('NMA', asOfIso);

    const importStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await deliveryRepo.importSyntheticServiceBaseline(tx, s4);
      await assuranceRepo.importSyntheticServiceWorkOrders(tx, s5);
      await assuranceRepo.runServiceSlaAndEscalationPass(tx, {
        asOfIso,
        actorSubject: 'demo-p4b-s6-cli',
        correlationId,
        isSynthetic: true,
      });

      const pass1 = await ctRepo.importSyntheticServiceSprint6(tx, s6, 'demo-p4b-s6-cli');
      const resCount1 = await tx.db.serviceResolution.count({ where: { municipalityId: tx.tenantId } });
      const evCount1 = await tx.db.completionEvidence.count({ where: { municipalityId: tx.tenantId } });
      const fbCount1 = await tx.db.citizenFeedback.count({ where: { municipalityId: tx.tenantId } });
      const perfCount1 = await tx.db.servicePerformance.count({
        where: { municipalityId: tx.tenantId, periodCode: s6.periodCode },
      });

      const pass2 = await ctRepo.importSyntheticServiceSprint6(tx, s6, 'demo-p4b-s6-cli');
      const resCount2 = await tx.db.serviceResolution.count({ where: { municipalityId: tx.tenantId } });
      const evCount2 = await tx.db.completionEvidence.count({ where: { municipalityId: tx.tenantId } });
      const fbCount2 = await tx.db.citizenFeedback.count({ where: { municipalityId: tx.tenantId } });
      const perfCount2 = await tx.db.servicePerformance.count({
        where: { municipalityId: tx.tenantId, periodCode: s6.periodCode },
      });

      return {
        pass1,
        pass2,
        resCount1,
        resCount2,
        evCount1,
        evCount2,
        fbCount1,
        fbCount2,
        perfCount1,
        perfCount2,
      };
    });

    console.log('[1/6] Idempotent Sprint 6 Synthetic Import (2 Consecutive Passes)');
    console.log(
      `  - Pass 1: ${importStats.pass1.resolutionsImported} resolutions, ${importStats.pass1.evidenceImported} evidence, ${importStats.pass1.feedbackImported} zero-PII feedback, ${importStats.pass1.repeatFailuresDetected} repeat cluster(s), ${importStats.pass1.performanceScopesPersisted} performance rollups`,
    );
    console.log(
      `  - Replay stability (0 duplicates): resolutions ${importStats.resCount1}->${importStats.resCount2}, evidence ${importStats.evCount1}->${importStats.evCount2}, feedback ${importStats.fbCount1}->${importStats.fbCount2}, perf ${importStats.perfCount1}->${importStats.perfCount2}`,
    );
    if (
      importStats.resCount1 !== importStats.resCount2 ||
      importStats.evCount1 !== importStats.evCount2 ||
      importStats.fbCount1 !== importStats.fbCount2 ||
      importStats.perfCount1 !== importStats.perfCount2
    ) {
      throw new Error('Duplicate Sprint 6 records created during idempotent replay!');
    }
    console.log('');

    // 2. Segregation of Duties (SoD) & Completion Evidence Verification Proof
    const sodStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const resolutions = await ctRepo.listResolutions(tx, { limit: 100 });
      const res6002 = resolutions.find((r) => r.resolutionRef === 'RES-NMA-2026-6002');
      const res6004 = resolutions.find((r) => r.resolutionRef === 'RES-NMA-2026-6004');
      if (!res6002 || !res6004) {
        throw new Error('Expected seeded Sprint 6 resolutions RES-NMA-2026-6002 and RES-NMA-2026-6004.');
      }

      // 2a. Self-verification MUST fail (SoD)
      let selfVerifyBlocked = false;
      try {
        await ctRepo.verifyResolution(tx, {
          resolutionId: res6004.id,
          expectedVersion: res6004.version,
          targetStatus: 'verified',
          verifiedBy: res6004.reportedBy,
          verificationNote: 'Attempting disallowed self-verification',
        });
      } catch (err) {
        if (err instanceof ServiceVerificationSodError) {
          selfVerifyBlocked = true;
        } else {
          throw err;
        }
      }

      // 2b. Missing-evidence verification MUST fail
      let missingEvidenceBlocked = false;
      try {
        await ctRepo.verifyResolution(tx, {
          resolutionId: res6002.id,
          expectedVersion: res6002.version,
          targetStatus: 'verified',
          verifiedBy: 'independent-qa-verifier-01',
          verificationNote: 'Attempting verification with zero completion evidence',
        });
      } catch (err) {
        if (err instanceof ServiceEvidenceRequiredError) {
          missingEvidenceBlocked = true;
        } else {
          throw err;
        }
      }

      // 2c. Independent verifier approves RES-NMA-2026-6004 (which has accepted geo_checkin evidence)
      const verified = await ctRepo.verifyResolution(tx, {
        resolutionId: res6004.id,
        expectedVersion: res6004.version,
        targetStatus: 'verified',
        verifiedBy: 'independent-qa-verifier-01',
        verificationNote: 'Independent QA verified stormwater culvert clearance via GPS check-in.',
      });

      await auditRepo.append(tx, {
        actor: 'independent-qa-verifier-01',
        action: 'service_resolution.verify',
        objectType: 'ServiceResolution',
        objectId: verified.id,
        correlationId,
        diff: {
          resolutionRef: verified.resolutionRef,
          verificationStatus: verified.verificationStatus,
          isVerifiedResolution: verified.isVerifiedResolution,
          reportedBy: verified.reportedBy,
          verifiedBy: verified.verifiedBy,
        },
      });

      // Refresh performance rollups to reflect newly verified resolution
      await ctRepo.computeAndPersistPerformanceRollups(tx, {
        periodCode: s6.periodCode,
        asOfIso,
        actorSubject: 'demo-p4b-s6-cli',
      });

      return { selfVerifyBlocked, missingEvidenceBlocked, verified };
    });

    console.log('[2/6] Segregation of Duties (SoD) & Completion Evidence Verification');
    console.log(
      `  - Self-verification blocked (reportedBy === verifiedBy): ${String(sodStats.selfVerifyBlocked)}`,
    );
    console.log(
      `  - Zero-evidence verification blocked (RES-NMA-2026-6002): ${String(sodStats.missingEvidenceBlocked)}`,
    );
    console.log(
      `  - Independent verification succeeded (RES-NMA-2026-6004): status=${sodStats.verified.verificationStatus}, isVerified=${String(sodStats.verified.isVerifiedResolution)}, reportedBy=${sodStats.verified.reportedBy}, verifiedBy=${sodStats.verified.verifiedBy ?? 'none'}`,
    );
    if (
      !sodStats.selfVerifyBlocked ||
      !sodStats.missingEvidenceBlocked ||
      !sodStats.verified.isVerifiedResolution
    ) {
      throw new Error('SoD or completion evidence guardrail check failed!');
    }
    console.log('');

    // 3. Repeat Failure Detection vs Open Duplicate Cluster Exclusion
    const repeatStats = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const r1 = await ctRepo.detectAndSyncRepeatFailures(tx);
      const r2 = await ctRepo.detectAndSyncRepeatFailures(tx);
      return { r1, r2 };
    });
    const sanCluster = repeatStats.r2.find((rf) => rf.serviceCategoryCode === 'SAN-SEWER');
    const leakedDuplicate = repeatStats.r2.some((rf) => rf.relatedRequestRefs.includes('SR-NMA-2026-4006'));

    console.log('[3/6] Repeat Infrastructure Failure Detection (Open Duplicates Strictly Excluded)');
    console.log(
      `  - Clusters detected (replay stable ${repeatStats.r1.length} -> ${repeatStats.r2.length}): ${sanCluster ? `${sanCluster.serviceCategoryCode} (${sanCluster.relatedRequestRefs.join(', ')}, indicatorOnly=${String(sanCluster.indicatorOnly)})` : 'NONE'}`,
    );
    console.log(`  - Open duplicate cluster (SR-NMA-2026-4006/4007) excluded: ${String(!leakedDuplicate)}`);
    if (
      !sanCluster ||
      !sanCluster.indicatorOnly ||
      leakedDuplicate ||
      repeatStats.r1.length !== repeatStats.r2.length
    ) {
      throw new Error('Repeat infrastructure failure separation assertion failed!');
    }
    console.log('');

    // 4. Executive Control Tower & Small-Count (< 5) GIS Privacy Suppression
    const { ctSuppressed, ctOperational } = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const sup = await ctRepo.getServiceControlTower(tx, {
        periodCode: s6.periodCode,
        applySmallCountSuppression: true,
      });
      const op = await ctRepo.getServiceControlTower(tx, {
        periodCode: s6.periodCode,
        applySmallCountSuppression: false,
      });
      return { ctSuppressed: sup, ctOperational: op };
    });

    const ward2Sup = ctSuppressed.geographicIntelligence.wards.find((w) => w.ward === 'Ward 2');
    const ward2Op = ctOperational.geographicIntelligence.wards.find((w) => w.ward === 'Ward 2');

    console.log('[4/6] Executive Service Delivery Control Tower & POPIA Small-Count (< 5) GIS Suppression');
    console.log(
      `  - Control Tower (${ctSuppressed.periodCode}): total=${ctSuppressed.totalRequests}, reported=${ctSuppressed.reportedResolvedCount}, verified=${ctSuppressed.verifiedResolvedCount} (${ctSuppressed.verificationRatePct ?? 'N/A'}%), SLA=${ctSuppressed.slaCompliancePct ?? 'N/A'}% (demoTargets=${String(ctSuppressed.usesDemonstrationStandards)}), citizenRating=${ctSuppressed.avgCitizenRating ?? 'N/A'}/5`,
    );
    console.log(
      `  - Performance scopes: wards=${ctSuppressed.wardPerformance.length}, regions=${ctSuppressed.regionalPerformance.length}, depts=${ctSuppressed.departmentalPerformance.length}, contractors=${ctSuppressed.contractorPerformance.length}, categories=${ctSuppressed.categoryPerformance.length}, methodology=${ctSuppressed.methodology.length} indicators`,
    );
    console.log(
      `  - GIS Small-Count Suppression (threshold < ${ctSuppressed.geographicIntelligence.suppressionThreshold}): suppressedWards=${ctSuppressed.geographicIntelligence.suppressedWardCount} | Ward 2 executive=${String(ward2Sup?.totalRequests)} (suppressed=${String(ward2Sup?.suppressedSmallCount)}) vs operational=${String(ward2Op?.totalRequests)}`,
    );
    if (!ward2Sup?.suppressedSmallCount || ward2Sup.totalRequests !== null || !ward2Op?.totalRequests) {
      throw new Error('Small-count GIS suppression assertion failed for sparse Ward 2!');
    }
    console.log('');

    // 5. OWASP-Safe 5-Sheet Executive Service Delivery XLSX Pack
    const built = await reportService.buildSections(demoA.id, 'service_control_tower_executive', {
      periodCode: s6.periodCode,
    });
    const totalRows = built.sections.reduce((acc, sec) => acc + sec.rows.length, 0);
    const xlsxBuffer = await buildAttributedXlsxBuffer(built.sections, {
      requestedBy: 'demo-p4b-s6-cli',
      generatedAtSast:
        DateTime.now().setZone('Africa/Johannesburg').toFormat('yyyy-MM-dd HH:mm:ss') + ' SAST',
      dataset: 'service_control_tower_executive',
      totalRows,
      includeSynthetic: built.containsSynthetic,
      attributionText: SERVICE_ASSURANCE_ATTRIBUTION,
    });
    const isZipMagic = xlsxBuffer[0] === 0x50 && xlsxBuffer[1] === 0x4b;

    console.log('[5/6] OWASP-Safe 5-Sheet Executive Service Delivery Report Pack (.xlsx)');
    console.log(
      `  - Built ${built.sections.length + 1} sheets (${built.sections.map((s) => s.sheet).join(', ')} + Attribution & Provenance), ${totalRows} data rows, ${xlsxBuffer.byteLength} bytes (valid XLSX=${String(isZipMagic)})`,
    );
    if (!isZipMagic || built.sections.length + 1 !== 5 || xlsxBuffer.byteLength < 1000) {
      throw new Error('Service Control Tower Executive XLSX pack validation failed!');
    }
    console.log('');

    // 6. Forced PostgreSQL RLS Isolation on demo-b & SHA-256 Audit Chain Integrity on demo-a
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => {
      const resolutions = await tx.db.serviceResolution.count();
      const evidence = await tx.db.completionEvidence.count();
      const repeats = await tx.db.repeatFailure.count();
      const perf = await tx.db.servicePerformance.count();
      const feedback = await tx.db.citizenFeedback.count();
      return { resolutions, evidence, repeats, perf, feedback };
    });
    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[6/6] Forced PostgreSQL RLS Isolation & Audit Chain Integrity');
    console.log(
      `  - Tenant B (${demoB.slug}) Sprint 6 visibility: resolutions=${demoBCounts.resolutions}, evidence=${demoBCounts.evidence}, repeats=${demoBCounts.repeats}, perf=${demoBCounts.perf}, feedback=${demoBCounts.feedback}`,
    );
    console.log(
      `  - Tenant A (${demoA.slug}) SHA-256 audit chain: valid=${String(auditChain.valid)} (checked=${auditChain.checkedCount})`,
    );
    if (
      demoBCounts.resolutions !== 0 ||
      demoBCounts.evidence !== 0 ||
      demoBCounts.repeats !== 0 ||
      demoBCounts.perf !== 0 ||
      demoBCounts.feedback !== 0 ||
      !auditChain.valid
    ) {
      throw new Error('Cross-tenant RLS isolation or audit chain verification failed!');
    }

    console.log('\nPhase 4B — Sprint 6 (Phase 4B Complete) demonstration succeeded.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

void main().catch((err: unknown) => {
  console.error('Phase 4B — Sprint 6 demo failed:', err);
  process.exitCode = 1;
});
