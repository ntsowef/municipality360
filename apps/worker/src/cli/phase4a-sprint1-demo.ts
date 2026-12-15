/**
 * Phase 4A — Sprint 1 Live Demonstration CLI (M360 Revenue Master Data, Tariffs & Synthetic Ingestion).
 *
 * Exercises end-to-end against local PostgreSQL 17 + PostGIS 3.6 (forced RLS):
 * 1. Verifies SimulatedBillingConnector & SimulatedMeteringConnector via @m360/integration-sdk
 *    (connection test, schema discovery, synthetic record streaming).
 * 2. Generates & validates a deterministic synthetic NMA dataset (accounts, properties, links,
 *    water/electricity meters, 2-year historical stepped tariffs + 3 deliberate invalid records).
 * 3. Imports into `demo-a` via `WorkerDatabaseService.runInTenant` (forced RLS), then replays a
 *    second time proving ZERO duplicate rows.
 * 4. Runs live exact Decimal.js historical stepped tariff calculations across FY2025/26 vs FY2026/27.
 * 5. Verifies forced PostgreSQL RLS isolation (`demo-b` sees 0 rows) and SHA-256 audit chain integrity.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm revenue:sprint1-demo`
 */
import { randomUUID } from 'node:crypto';

import { AuditRepository, DEMO_TENANTS, RevenueMasterRepository } from '@m360/database';
import {
  createDefaultConnectorRegistry,
  MapSecretResolver,
  SsrfSafeHttpClient,
  type SimulatedRevenueConnectorConfig,
} from '@m360/integration-sdk';
import {
  calculateTariffCharge,
  generateSyntheticRevenueDataset,
  resolveEffectiveTariffVersion,
  validateRevenueDatasetBatch,
  type TariffVersionDescriptor,
} from '@m360/revenue-engine';

import { loadWorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase4a-sprint1-demo.');
  }
  if (process.env.M360_ENVIRONMENT === 'production') {
    throw new Error('Refusing to run synthetic demo against production environment (AGENTS.md C7).');
  }

  const demoA = DEMO_TENANTS[0]; // NMA (licensed for revenue)
  const demoB = DEMO_TENANTS[1]; // EKU (not licensed for revenue; cross-tenant check)
  const correlationId = `demo-p4a-s1-${randomUUID().slice(0, 8)}`;

  console.log('=== Municipal360 Phase 4A — Sprint 1 (M360 Revenue) End-to-End Demo ===');
  console.log(`Tenant A: ${demoA.slug} (${demoA.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  // 1. Exercise SimulatedBillingConnector & SimulatedMeteringConnector via ConnectorRegistry
  const registry = createDefaultConnectorRegistry();
  const billingConn = registry.get<SimulatedRevenueConnectorConfig>('simulated_billing');
  const meteringConn = registry.get<SimulatedRevenueConnectorConfig>('simulated_metering');
  const secrets = new MapSecretResolver({});

  const http = new SsrfSafeHttpClient({ connectorKey: 'demo-revenue-s1', allowedHosts: [] });
  const connCtx = {
    tenantId: demoA.id,
    connectorId: '019b1000-0000-7000-8000-000000000090',
    connectorCode: 'synth-billing-master',
    sourceSystemCode: 'synth-billing',
    correlationId,
    config: {
      metroCode: 'NMA' as const,
      accountCount: 12,
      batchSize: 25,
      includeInvalidSamples: false,
      simulateOutage: false,
    },
    secrets,
    http,
  };

  const billingHealth = await billingConn.testConnection(connCtx);
  const meteringHealth = await meteringConn.testConnection(connCtx);
  const billingSchema = await billingConn.discoverSchema(connCtx);
  const meteringSchema = await meteringConn.discoverSchema(connCtx);

  let streamedBillingRecords = 0;
  for await (const batch of billingConn.fetchRecords(connCtx)) {
    streamedBillingRecords += batch.records.length;
  }
  let streamedMeteringRecords = 0;
  for await (const batch of meteringConn.fetchRecords(connCtx)) {
    streamedMeteringRecords += batch.records.length;
  }

  console.log('[1/5] Synthetic Billing & Metering Connectors (M360 Connect SDK)');
  console.log(
    `  - SimulatedBillingConnector:  status=${billingHealth.status}, schemaFields=${billingSchema.fields.length}, streamed=${streamedBillingRecords} records`,
  );
  console.log(
    `  - SimulatedMeteringConnector: status=${meteringHealth.status}, schemaFields=${meteringSchema.fields.length}, streamed=${streamedMeteringRecords} records\n`,
  );

  // 2. Validate deterministic synthetic dataset including deliberate invalid samples
  const dataset = generateSyntheticRevenueDataset('NMA', {
    accountCount: 12,
    includeInvalidSamples: true,
  });
  const validation = validateRevenueDatasetBatch(dataset);
  console.log('[2/5] Schema & Financial Pre-Ingestion Validation');
  console.log(
    `  - Checked: ${validation.totalChecked} | Valid: ${validation.validCount} | Quarantined Invalid: ${validation.rejectedCount}`,
  );
  for (const rej of validation.rejections) {
    console.log(`    * Rejected [${rej.entityType}] ${rej.sourceRecordRef}: ${rej.issues.join('; ')}`);
  }
  console.log('');

  // 3. Tenant-isolated idempotent import (run twice -> prove 0 duplicates)
  const workerDb = new WorkerDatabaseService(config);
  const revRepo = new RevenueMasterRepository();
  const auditRepo = new AuditRepository();

  try {
    const run1 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      const billingSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-billing' } },
        select: { id: true },
      });
      const meteringSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-metering' } },
        select: { id: true },
      });
      const summary = await revRepo.importValidatedDataset(tx, dataset, {
        actorSubject: 'demo-p4a-s1-cli',
        billingSourceSystemId: billingSys?.id ?? null,
        meteringSourceSystemId: meteringSys?.id ?? null,
        lineageBatchId: `${correlationId}-pass1`,
      });
      await auditRepo.append(tx, {
        actor: 'demo-p4a-s1-cli',
        action: 'revenue.sprint1_demo.import',
        objectType: 'CustomerAccount',
        objectId: tx.tenantId,
        correlationId,
        diff: {
          accountsImported: summary.accountsImported,
          propertiesImported: summary.propertiesImported,
          metersImported: summary.metersImported,
          tariffVersionsImported: summary.tariffVersionsImported,
          rejectedCount: summary.rejectedCount,
          isSynthetic: true,
        },
      });
      const counts = await revRepo.getOverviewSummary(tx);
      return { summary, counts };
    });

    const run2 = await workerDb.runInActiveTenant(demoA.id, async (tx) => {
      await revRepo.importValidatedDataset(tx, dataset, {
        actorSubject: 'demo-p4a-s1-cli',
        lineageBatchId: `${correlationId}-pass2-replay`,
      });
      return revRepo.getOverviewSummary(tx);
    });

    console.log('[3/5] Forced-RLS Tenant Import & Idempotent Replay Verification');
    console.log(
      `  - Pass 1 counts: accounts=${run1.counts.totalAccounts}, properties=${run1.counts.totalProperties}, meters=${run1.counts.totalMeters}, tariffs=${run1.counts.totalTariffs} (${run1.counts.activeTariffVersions} versions)`,
    );
    console.log(
      `  - Pass 2 replay: accounts=${run2.totalAccounts}, properties=${run2.totalProperties}, meters=${run2.totalMeters}, tariffs=${run2.totalTariffs} (${run2.activeTariffVersions} versions)`,
    );
    if (
      run1.counts.totalAccounts !== run2.totalAccounts ||
      run1.counts.totalProperties !== run2.totalProperties ||
      run1.counts.totalMeters !== run2.totalMeters ||
      run1.counts.activeTariffVersions !== run2.activeTariffVersions
    ) {
      throw new Error('Idempotency check failed: replay changed row counts!');
    }
    console.log('  - Replay delta: 0 duplicate records created (PASS)\n');

    // 4. Historical stepped tariff precision calculations (FY2025/26 vs FY2026/27) from persisted DB schedules
    const tariffs = await workerDb.runInActiveTenant(demoA.id, (tx) =>
      revRepo.listTariffs(tx, { activeOnly: true }),
    );
    const waterTariff = tariffs.find((t) => t.code === 'WAT-DOM-IBT');
    if (!waterTariff) {
      throw new Error('WAT-DOM-IBT tariff not found in tenant database.');
    }
    const descriptors: TariffVersionDescriptor[] = waterTariff.versions.map((v) => ({
      id: v.id,
      tariffCode: waterTariff.code,
      tariffName: waterTariff.name,
      serviceType: waterTariff.serviceType,
      unitOfMeasure: waterTariff.unitOfMeasure,
      versionNumber: v.versionNumber,
      status: v.status,
      effectiveFrom: v.effectiveFrom.toISOString().slice(0, 10),
      effectiveTo: v.effectiveTo ? v.effectiveTo.toISOString().slice(0, 10) : null,
      vatRatePct: v.vatRatePct.toFixed(2),
      councilResolutionRef: v.councilResolutionRef,
      scheduleSha256: v.scheduleSha256,
      components: v.components.map((c) => ({
        sortOrder: c.sortOrder,
        componentKind: c.componentKind,
        label: c.label,
        tierMinUnits: c.tierMinUnits ? c.tierMinUnits.toFixed(4) : null,
        tierMaxUnits: c.tierMaxUnits ? c.tierMaxUnits.toFixed(4) : null,
        rateZar: c.rateZar.toFixed(6),
        unitOfMeasure: c.unitOfMeasure,
        isVatExempt: c.isVatExempt,
        seasonCode: c.seasonCode,
      })),
    }));

    const vFy26 = resolveEffectiveTariffVersion(descriptors, '2026-06-30');
    const vFy27 = resolveEffectiveTariffVersion(descriptors, '2026-07-01');
    if (!vFy26 || !vFy27) {
      throw new Error('Expected both FY2025/26 and FY2026/27 tariff versions.');
    }

    const qFy26 = calculateTariffCharge({
      version: vFy26,
      asOfDate: '2026-06-30',
      consumptionUnits: '25.0000',
    });
    const qFy27 = calculateTariffCharge({
      version: vFy27,
      asOfDate: '2026-07-01',
      consumptionUnits: '25.0000',
    });

    console.log('[4/5] Exact Decimal.js Historical Stepped Tariff Calculations (25.0000 kL Domestic Water)');
    console.log(
      `  - FY2025/26 (2026-06-30, v${qFy26.versionNumber}): Excl VAT R ${qFy26.subtotalExclVatZar} + VAT R ${qFy26.totalVatZar} = R ${qFy26.totalInclVatZar} (SHA ${qFy26.scheduleSha256.slice(0, 12)}...)`,
    );
    console.log(
      `  - FY2026/27 (2026-07-01, v${qFy27.versionNumber}): Excl VAT R ${qFy27.subtotalExclVatZar} + VAT R ${qFy27.totalVatZar} = R ${qFy27.totalInclVatZar} (SHA ${qFy27.scheduleSha256.slice(0, 12)}...)\n`,
    );

    // 5. Cross-tenant RLS isolation & audit chain verification
    const demoBCounts = await workerDb.runInActiveTenant(demoB.id, (tx) => revRepo.getOverviewSummary(tx));
    const auditChain = await workerDb.runInActiveTenant(demoA.id, (tx) => auditRepo.verifyChain(tx));

    console.log('[5/5] Forced RLS Isolation & Audit Chain Integrity');
    console.log(
      `  - Tenant B (${demoB.slug}) visibility of Tenant A revenue records: accounts=${demoBCounts.totalAccounts}, properties=${demoBCounts.totalProperties}, meters=${demoBCounts.totalMeters}, tariffs=${demoBCounts.totalTariffs} (PASS)`,
    );
    console.log(
      `  - Tenant A SHA-256 Audit Chain: valid=${auditChain.valid}, checkedCount=${auditChain.checkedCount}`,
    );

    if (demoBCounts.totalAccounts !== 0 || demoBCounts.totalTariffs !== 0 || !auditChain.valid) {
      throw new Error('Isolation or audit chain verification failed!');
    }
    console.log('\nPhase 4A Sprint 1 live demonstration PASSED.');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
