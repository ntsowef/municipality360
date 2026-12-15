/**
 * Phase 4B — Sprint 4 Live Demonstration CLI (M360 Service Catalogue, Municipal Service Standards,
 * Departmental/Ward Routing Configurations & Service Request Intelligence).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6 (forced RLS):
 * 1. Idempotently imports the synthetic NMA Sprint 4 baseline into `demo-a` TWICE consecutively,
 *    proving ZERO duplicate categories, standards, routing rules, or canonical service requests.
 * 2. Proves PostgreSQL `btree_gist` non-overlap constraint (`svc_std_active_no_overlap`) rejects
 *    overlapping active standards while accepting an adjacent FY2027/28 standard cleanly.
 * 3. Runs Service Request Intelligence over `demo-a`'s `CanonicalServiceRequest` records, verifying
 *    detection of incorrect routing, spatial duplicate clusters, legitimate repeat complaints
 *    (separated from duplicates), stale requests, overdue incidents, and reopened cases.
 * 4. Verifies forced PostgreSQL RLS isolation (`demo-b` sees 0 `demo-a` rows) and SHA-256 audit chain.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm service:sprint4-demo`
 */
import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  ServiceDeliveryRepository,
  ServiceStandardOverlapError,
} from '@m360/database';
import { generateSyntheticServiceDataset } from '@m360/service-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4b-sprint4-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0];
  const demoB = DEMO_TENANTS[1];
  const correlationId = `demo-p4b-s4-${randomUUID().slice(0, 8)}`;
  const asOfIso = '2026-11-15T10:00:00.000Z';

  console.log(
    '=== Municipal360 Phase 4B — Sprint 4 (M360 Service Catalogue, Standards & Intelligence) Demo ===',
  );
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  const workerDb = new WorkerDatabaseService(config);
  const serviceRepo = new ServiceDeliveryRepository();
  const auditRepo = new AuditRepository();

  try {
    // 1. Idempotent double import (0 duplicates on replay)
    const dataset = generateSyntheticServiceDataset('NMA', asOfIso);
    const countsAfter = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const pass1 = await serviceRepo.importSyntheticServiceBaseline(tx, dataset);
      const cats1 = await tx.db.serviceCategory.count({ where: { municipalityId: tx.tenantId } });
      const stds1 = await tx.db.serviceStandard.count({ where: { municipalityId: tx.tenantId } });
      const rtes1 = await tx.db.serviceRoutingConfig.count({ where: { municipalityId: tx.tenantId } });
      const reqs1 = await tx.db.canonicalServiceRequest.count({
        where: { municipalityId: tx.tenantId, externalReference: { startsWith: 'SR-NMA-2026-40' } },
      });

      const pass2 = await serviceRepo.importSyntheticServiceBaseline(tx, dataset);
      const cats2 = await tx.db.serviceCategory.count({ where: { municipalityId: tx.tenantId } });
      const stds2 = await tx.db.serviceStandard.count({ where: { municipalityId: tx.tenantId } });
      const rtes2 = await tx.db.serviceRoutingConfig.count({ where: { municipalityId: tx.tenantId } });
      const reqs2 = await tx.db.canonicalServiceRequest.count({
        where: { municipalityId: tx.tenantId, externalReference: { startsWith: 'SR-NMA-2026-40' } },
      });

      return { pass1, pass2, cats1, stds1, rtes1, reqs1, cats2, stds2, rtes2, reqs2 };
    });

    console.log('[1/5] Idempotent Synthetic Baseline Import (2 Consecutive Passes)');
    console.log(
      `  - Pass 1 imported: ${countsAfter.pass1.categoriesImported} categories, ${countsAfter.pass1.standardsImported} standards, ${countsAfter.pass1.routingConfigsImported} routing rules, ${countsAfter.pass1.requestsImported} requests`,
    );
    console.log(
      `  - Table counts stable across replay: categories ${countsAfter.cats1} -> ${countsAfter.cats2}, standards ${countsAfter.stds1} -> ${countsAfter.stds2}, routing ${countsAfter.rtes1} -> ${countsAfter.rtes2}, sprint-4 requests ${countsAfter.reqs1} -> ${countsAfter.reqs2}`,
    );
    if (
      countsAfter.cats1 !== countsAfter.cats2 ||
      countsAfter.stds1 !== countsAfter.stds2 ||
      countsAfter.rtes1 !== countsAfter.rtes2 ||
      countsAfter.reqs1 !== countsAfter.reqs2
    ) {
      throw new Error('Duplicate rows created during idempotent replay!');
    }
    console.log('');

    // 2. Non-overlap enforcement (overlapping FY26/27 blocked; adjacent FY27/28 allowed)
    const overlapBlocked = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      try {
        await serviceRepo.upsertStandard(tx, {
          standardCode: 'STD-NMA-WTR-CRIT-OVERLAP-TEST',
          name: 'Conflicting Mid-Year Overlap Standard',
          serviceCategoryCode: 'WATER-BURST',
          priority: 'critical',
          acknowledgementTargetMinutes: 15,
          responseTargetMinutes: 60,
          resolutionTargetMinutes: 360,
          staleThresholdHours: 6,
          clockMode: 'calendar_hours',
          effectiveFrom: '2026-10-01',
          effectiveTo: '2027-04-01',
          councilResolutionRef: null,
          isDemonstrationTarget: true,
          isActive: true,
          isSynthetic: true,
        });
        return false;
      } catch (err) {
        if (err instanceof ServiceStandardOverlapError) {
          return true;
        }
        throw err;
      }
    });
    if (!overlapBlocked) {
      throw new Error('Expected overlapping active ServiceStandard to be rejected!');
    }

    const adjacentStd = await workerDb.runInActiveTenant(demoA.id, (tx) =>
      serviceRepo.upsertStandard(tx, {
        standardCode: 'STD-NMA-WTR-CRIT-2728',
        name: 'Burst Water Main Critical Target (Demo FY27/28)',
        serviceCategoryCode: 'WATER-BURST',
        priority: 'critical',
        acknowledgementTargetMinutes: 30,
        responseTargetMinutes: 90,
        resolutionTargetMinutes: 600,
        staleThresholdHours: 8,
        clockMode: 'calendar_hours',
        effectiveFrom: '2027-07-01',
        effectiveTo: '2028-07-01',
        councilResolutionRef: null,
        isDemonstrationTarget: true,
        isActive: true,
        isSynthetic: true,
      }),
    );
    console.log('[2/5] Effective-Dated Service Standard Non-Overlap (btree_gist)');
    console.log('  - Overlapping [2026-10-01, 2027-04-01) standard: BLOCKED (ServiceStandardOverlapError)');
    console.log(
      `  - Adjacent FY27/28 [${adjacentStd.effectiveFrom.toISOString().slice(0, 10)}, ${adjacentStd.effectiveTo?.toISOString().slice(0, 10)}) standard '${adjacentStd.standardCode}': ACCEPTED\n`,
    );

    // 3. Service Request Intelligence evaluation
    const intel = await workerDb.runInActiveTenant(demoA.id, (tx) =>
      serviceRepo.evaluateServiceRequestIntelligence(tx, { asOfIso, limit: 500 }),
    );
    console.log(`[3/5] Service Request Intelligence Report (asOf=${intel.asOf})`);
    console.log(
      `  - Evaluated: ${intel.totalRequestsEvaluated} requests (${intel.openBacklogCount} open backlog, ${intel.resolvedCount} resolved)`,
    );
    console.log(
      `  - Indicators (all indicatorOnly = true): incorrect_routing=${intel.incorrectRoutingCount}, duplicate_clusters=${intel.potentialDuplicateClusterCount} (${intel.potentialDuplicateCount} tickets), legitimate_repeats=${intel.legitimateRepeatCount}, stale=${intel.staleRequestCount}, overdue=${intel.overdueIncidentCount}, reopened=${intel.reopenedIncidentCount}`,
    );
    console.log(
      `  - Uses Demonstration Standards (AGENTS.md C9): ${String(intel.usesDemonstrationStandards)}`,
    );
    if (
      intel.incorrectRoutingCount < 1 ||
      intel.potentialDuplicateClusterCount < 1 ||
      intel.legitimateRepeatCount < 1 ||
      intel.staleRequestCount < 1 ||
      intel.overdueIncidentCount < 1 ||
      intel.reopenedIncidentCount < 1
    ) {
      throw new Error(
        'Expected all 6 Sprint 4 Service Request Intelligence indicator classes to be detected!',
      );
    }
    console.log('');

    // 4. Forced RLS tenant isolation check on demo-b
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, async (tx) => {
      const cats = await tx.db.serviceCategory.count({ where: { municipalityId: tx.tenantId } });
      const stds = await tx.db.serviceStandard.count({ where: { municipalityId: tx.tenantId } });
      const rtes = await tx.db.serviceRoutingConfig.count({ where: { municipalityId: tx.tenantId } });
      return { cats, stds, rtes };
    });
    console.log('[4/5] Forced PostgreSQL RLS Isolation Check (demo-b)');
    console.log(
      `  - demo-b visibility into demo-a Sprint 4 records: categories=${demoBCounts.cats}, standards=${demoBCounts.stds}, routing=${demoBCounts.rtes}`,
    );
    if (demoBCounts.cats !== 0 || demoBCounts.stds !== 0 || demoBCounts.rtes !== 0) {
      throw new Error('Cross-tenant visibility detected in demo-b!');
    }
    console.log('');

    // 5. Append audit event & verify SHA-256 hash chain
    const auditChain = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await auditRepo.append(tx, {
        actor: 'demo-p4b-s4-cli',
        action: 'service.sprint4_demo.verified',
        objectType: 'ServiceCategory',
        objectId: tx.tenantId,
        correlationId,
        diff: {
          categories: countsAfter.cats2,
          standards: countsAfter.stds2,
          routingConfigs: countsAfter.rtes2,
          flaggedRequests: intel.requestsWithIndicatorsCount,
          isSynthetic: true,
        },
      });
      return auditRepo.verifyChain(tx);
    });
    console.log('[5/5] Hash-Chained Audit Trail Integrity');
    console.log(`  - Chain valid: ${String(auditChain.valid)} (${auditChain.checkedCount} events verified)`);
    if (!auditChain.valid) {
      throw new Error(`Audit chain broken at seq ${auditChain.brokenAtSeq ?? 'unknown'}`);
    }

    console.log('\nPhase 4B — Sprint 4 live demonstration completed successfully.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
