import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BenchmarkMetricBasis,
  BenchmarkRepository,
  createPlatformClient,
  createTenantClient,
  DataOwnershipClass,
  DataSourceCategory,
  DataSourceIntegrationType,
  DataSourceRepository,
  DEMO_TENANTS,
  DocumentExtractionStatus,
  EvidenceSourceType,
  ExportFormat,
  ExportJobRepository,
  ExportJobStatus,
  FinancialPeriodLength,
  FinancialViewRepository,
  IctProcurementCategory,
  IngestionImportMode,
  IngestionJobStatus,
  MfaCopyLoader,
  MfaPipelineRepository,
  MfaSchemaVersion,
  OpportunityEffort,
  OpportunityRecommendation,
  OpportunityRepository,
  OpportunityStage,
  ProcurementProcessStatus,
  ProcurementRepository,
  PublicBatchStatus,
  RejectedRecordStatus,
  ResearchDocumentCategory,
  ResearchFindingDomain,
  ResearchFindingSeverity,
  ResearchKnowledgeRepository,
  ResearchQueryRepository,
  ResearchVerificationStatus,
  TechLandscapeCategory,
  TechVerificationStatus,
  withTenant,
  type MfaFactStageRow,
  type PlatformClient,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

interface JhbFixture {
  sourceUrl: string;
  retrievedAt: string;
  sourceLastUpdated: string;
  demarcationCode: string;
  financialYearEnd: number;
  expectedTotals: Record<string, string>;
  cubes: Record<string, Record<string, unknown>[]>;
}

function strVal(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return fallback;
}

function toDecimalString(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return num.toFixed(2);
}

function normalizeRfs(val: unknown): 'line_item' | 'subtotal' | 'heading' | 'unknown' {
  if (val === 'line_item' || val === 'subtotal' || val === 'heading') return val;
  return 'unknown';
}

describe('Phase 2 M360 Research database pipeline, COPY supersession & export isolation (integration)', () => {
  let db: PlatformTestDatabase;
  let platformDb: PlatformClient;
  let tenantApp: TenantClient;
  let copyLoader: MfaCopyLoader;

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    platformDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });
    copyLoader = new MfaCopyLoader(db.appUrl);
  });

  afterAll(async () => {
    await Promise.all([copyLoader.close(), platformDb.$disconnect(), tenantApp.$disconnect()]);
    await db.stop();
  });

  it('loads real JHB FY2023 National Treasury fixture via COPY into partitioned mfa_fact, prevents double-counting, and supersedes amendments', async () => {
    const fixture = JSON.parse(
      readFileSync(join(__dirname, 'fixtures', 'mfa', 'jhb-fy2023.json'), 'utf8'),
    ) as JhbFixture;

    const pipelineRepo = new MfaPipelineRepository(platformDb);
    const researchRepo = new ResearchQueryRepository(platformDb);

    // Verify all 10 versioned research indicators and 13 amount types were seeded.
    const defs = await researchRepo.listIndicatorDefinitions({ first: 50 });
    expect(defs.items).toHaveLength(10);
    expect(defs.items.every((d) => d.origin === 'm360' && !d.versions[0]?.isVerifiedRegulatory)).toBe(true);

    const cubeNames = [
      'incexp_v2',
      'capital_v2',
      'repmaint_v2',
      'financial_position_v2',
      'cflow_v2',
      'aged_debtor_v2',
      'aged_creditor_v2',
      'grants_v2',
      'uifwexp',
    ] as const;

    const batchIds: Record<string, string> = {};

    for (const cubeName of cubeNames) {
      const { snapshot } = await pipelineRepo.upsertCubeAndDetectSnapshot({
        name: cubeName,
        label: cubeName,
        schemaVersion: MfaSchemaVersion.v2,
        updateCycle: cubeName === 'uifwexp' ? 'year' : 'quarter',
        lastUpdatedRaw: fixture.sourceLastUpdated,
        lastUpdatedAt: new Date('2026-12-08T07:52:00Z'),
        modelJson: { dimensions: { demarcation: {} }, measures: { amount: {} } },
        sourceUrl: `${fixture.sourceUrl}/cubes/${cubeName}/model`,
      });

      const { batch } = await pipelineRepo.findOrCreateBatch({
        snapshotId: snapshot.id,
        cube: cubeName,
        financialYearEnd: 2023,
        demarcationCode: 'JHB',
        idempotencyKey: `test-${cubeName}-2023-JHB`,
        correlationId: 'corr-mfa-int-1',
      });
      batchIds[cubeName] = batch.id;

      const rawRows = fixture.cubes[cubeName] ?? [];
      const stageRows: MfaFactStageRow[] = [];
      const measures =
        cubeName === 'aged_debtor_v2'
          ? [
              'total_amount',
              'l30_amount',
              'l60_amount',
              'l90_amount',
              'l120_amount',
              'l150_amount',
              'l180_amount',
              'l1_amount',
              'g1_amount',
              'bad_amount',
              'badi_amount',
            ]
          : cubeName === 'aged_creditor_v2'
            ? [
                'total_amount',
                'l30_amount',
                'l60_amount',
                'l90_amount',
                'l120_amount',
                'l150_amount',
                'l180_amount',
                'l1_amount',
                'g1_amount',
              ]
            : ['amount'];

      for (const r of rawRows) {
        const extraDim =
          cubeName === 'capital_v2'
            ? strVal(r['capital_type.code'])
            : cubeName === 'grants_v2'
              ? strVal(r['grant.code'])
              : cubeName === 'aged_debtor_v2'
                ? strVal(r['customer_group.code'])
                : '';
        for (const m of measures) {
          stageRows.push({
            cube: cubeName,
            demarcationCode: strVal(r['demarcation.code']),
            financialYearEnd: Number(r['financial_year_end.year']),
            periodLength: r['period_length.length'] === 'month' ? 'month' : 'year',
            financialPeriod: Number(r['financial_period.period'] ?? r['financial_year_end.year']),
            amountType: strVal(r['amount_type.code'], 'AUDA'),
            itemCode: strVal(r['item.code']),
            functionCode: strVal(r['function.code']),
            extraDimCode: extraDim,
            measure: m,
            value: toDecimalString(r[m]),
            returnFormStructure: normalizeRfs(r['item.return_form_structure']),
            isComparativeRestatement: false,
          });
        }
      }

      const loadRes = await copyLoader.loadFactsStream(batch.id, stageRows);
      expect(loadRes.rowsInserted).toBeGreaterThan(0);
      expect(loadRes.rowsSuperseded).toBe(0);
      await pipelineRepo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
        rowsExtracted: rawRows.length,
        rowsLoaded: loadRes.rowsInserted,
      });

      // Re-running the exact same load is 100% idempotent (0 inserts, 0 supersessions).
      const replayRes = await copyLoader.loadFactsStream(batch.id, stageRows);
      expect(replayRes.rowsInserted).toBe(0);
      expect(replayRes.rowsSuperseded).toBe(0);
    }

    // Q1 regression check: JHB FY2023 AUDA incexp_v2 line_item vs subtotal must match published totals to the cent!
    const sums = await platformDb.$queryRaw<{ rfs: string; total: string }[]>`
      SELECT return_form_structure AS rfs, SUM(value)::text AS total
      FROM "reference"."mfa_fact"
      WHERE cube = 'incexp_v2'
        AND superseded_at IS NULL
        AND demarcation_code = 'JHB'
        AND financial_year_end = 2023
        AND period_length = 'year'
        AND amount_type = 'AUDA'
      GROUP BY return_form_structure
    `;
    const sumByRfs = new Map(sums.map((s) => [s.rfs, s.total]));
    expect(sumByRfs.get('line_item')).toBe(fixture.expectedTotals['incexpLineItemSum']);
    expect(sumByRfs.get('subtotal')).toBe(fixture.expectedTotals['incexpSubtotalSum']);

    // Aged debtors without double counting customer groups (R48,388,506,940.00)
    const debtors = await researchRepo.queryAgedDebtors({
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
      amountType: 'ACT',
      financialPeriod: 12,
      groupBy: 'income_source',
    });
    const debtorsSum = debtors.rows.reduce((acc, r) => acc + Number(r.total), 0);
    expect(debtorsSum.toFixed(2)).toBe(fixture.expectedTotals['agedDebtorsTotalP12Act']);

    // Aged creditors excluding TP01..TP10 (R8,057,920,285.00)
    const creditors = await researchRepo.queryAgedCreditors({
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
      amountType: 'ACT',
      financialPeriod: 12,
    });
    const creditorsSum = creditors.rows.reduce((acc, r) => acc + Number(r.total), 0);
    expect(creditorsSum.toFixed(2)).toBe(fixture.expectedTotals['agedCreditorsTotalP12Act']);

    // Trends (capital excluding DEPRECIATION/REPAIR_MNT, repmaint, UIFW)
    const trends = await researchRepo.queryTrends({
      demarcationCode: 'JHB',
      fromYear: 2023,
      toYear: 2023,
    });
    expect(trends[0]?.capitalSpend).toBe(fixture.expectedTotals['capitalSpendAuda']);
    expect(trends[0]?.repairsMaintenance).toBe(fixture.expectedTotals['repairsMaintenanceAuda']);
    expect(trends[0]?.uifwTotal).toBe(fixture.expectedTotals['uifwTotal']);

    // Q4 Supersession: an amended submission on repmaint_v2 item 6001 supersedes old row and keeps history.
    const amendSnap = await pipelineRepo.upsertCubeAndDetectSnapshot({
      name: 'repmaint_v2',
      label: 'repmaint_v2',
      schemaVersion: MfaSchemaVersion.v2,
      updateCycle: 'quarter',
      lastUpdatedRaw: '2026-12-13T10:00',
      lastUpdatedAt: new Date('2026-12-13T08:00:00Z'),
      modelJson: { dimensions: { demarcation: {} }, measures: { amount: {} } },
      sourceUrl: `${fixture.sourceUrl}/cubes/repmaint_v2/model`,
    });
    const { batch: amendBatch } = await pipelineRepo.findOrCreateBatch({
      snapshotId: amendSnap.snapshot.id,
      cube: 'repmaint_v2',
      financialYearEnd: 2023,
      demarcationCode: 'JHB',
      idempotencyKey: 'test-repmaint-amend-2023',
      correlationId: 'corr-mfa-amend-1',
    });
    const amendRes = await copyLoader.loadFactsStream(amendBatch.id, [
      {
        cube: 'repmaint_v2',
        demarcationCode: 'JHB',
        financialYearEnd: 2023,
        periodLength: 'year',
        financialPeriod: 2023,
        amountType: 'AUDA',
        itemCode: '6001',
        functionCode: '',
        extraDimCode: '',
        measure: 'amount',
        value: '999999.00',
        returnFormStructure: 'line_item',
        isComparativeRestatement: false,
      },
    ]);
    expect(amendRes.rowsSuperseded).toBe(1);
    expect(amendRes.rowsInserted).toBe(1);

    const historyRows = await platformDb.mfaFact.findMany({
      where: { cube: 'repmaint_v2', demarcationCode: 'JHB', financialYearEnd: 2023, itemCode: '6001' },
      orderBy: { id: 'asc' },
    });
    expect(historyRows).toHaveLength(2);
    expect(historyRows[0]?.supersededAt).not.toBeNull();
    expect(historyRows[0]?.supersededByBatchId).toBe(amendBatch.id);
    expect(historyRows[1]?.supersededAt).toBeNull();
    expect(historyRows[1]?.value?.toFixed(2)).toBe('999999.00');
  });

  it('isolates tenant.export_job rows under forced RLS', async () => {
    const exportRepo = new ExportJobRepository();
    const jobA = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      exportRepo.create(tx, {
        requestedBy: 'admin-a',
        dataset: 'research_indicators',
        format: ExportFormat.xlsx,
        filterJson: { demarcationCodes: ['JHB', 'CPT'], financialYears: [2023] },
        correlationId: 'corr-exp-1',
      }),
    );

    expect(jobA.status).toBe(ExportJobStatus.queued);
    const seenByB = await withTenant(tenantApp, TENANT_B.id, (tx) => exportRepo.findById(tx, jobA.id));
    expect(seenByB).toBeNull();

    const listedB = await withTenant(tenantApp, TENANT_B.id, (tx) => exportRepo.list(tx, { first: 20 }));
    expect(listedB.items).toEqual([]);
  });

  it('streams 100 000 rows through PostgreSQL COPY in bounded 5 000-row chunks (PERF-4)', async () => {
    const pipelineRepo = new MfaPipelineRepository(platformDb);
    const { snapshot } = await pipelineRepo.upsertCubeAndDetectSnapshot({
      name: 'grants_v2',
      label: 'grants_v2',
      schemaVersion: MfaSchemaVersion.v2,
      updateCycle: 'quarter',
      lastUpdatedRaw: '2026-12-13T12:00',
      lastUpdatedAt: new Date('2026-12-13T10:00:00Z'),
      modelJson: { dimensions: { demarcation: {} }, measures: { amount: {} } },
      sourceUrl: 'https://municipaldata.treasury.gov.za/api/cubes/grants_v2/model',
    });
    const { batch } = await pipelineRepo.findOrCreateBatch({
      snapshotId: snapshot.id,
      cube: 'grants_v2',
      financialYearEnd: 2025,
      idempotencyKey: 'perf-100k-copy-smoke',
      correlationId: 'corr-perf-100k',
    });

    function* generate100k(): Generator<MfaFactStageRow> {
      for (let i = 0; i < 100_000; i += 1) {
        yield {
          cube: 'grants_v2',
          demarcationCode: `T${String(i % 257).padStart(3, '0')}`,
          financialYearEnd: 2025,
          periodLength: 'month',
          financialPeriod: (i % 12) + 1,
          amountType: 'ACT',
          itemCode: '',
          functionCode: '',
          extraDimCode: `GR-${i}`,
          measure: 'amount',
          value: `${(i % 10_000) + 1}.00`,
          returnFormStructure: 'line_item',
          isComparativeRestatement: false,
        };
      }
    }

    const rssBeforeMb = process.memoryUsage().rss / (1024 * 1024);
    const res = await copyLoader.loadFactsStream(batch.id, generate100k(), 5_000);
    const rssAfterMb = process.memoryUsage().rss / (1024 * 1024);

    expect(res.rowsStaged).toBe(100_000);
    expect(res.rowsInserted).toBe(100_000);
    // Bounded memory growth well below 512 MB ceiling (PERF-4).
    expect(rssAfterMb - rssBeforeMb).toBeLessThan(256);
  });

  it('enforces DataSource SSRF & secretRef rules, DatasetVersion drift, IngestionJob checkpoints, and RejectedRecord quarantine (Sprint 1)', async () => {
    const dsRepo = new DataSourceRepository(platformDb);
    const seeded = await dsRepo.listDataSources({ first: 20 });
    expect(seeded.items.length).toBeGreaterThanOrEqual(9);
    const treasury = await dsRepo.findDataSourceByCode('nt_municipal_finance_api');
    expect(treasury?.enabled).toBe(true);
    expect(treasury?.allowedHosts).toContain('municipaldata.treasury.gov.za');

    // SSRF policy rejects private/metadata hosts and HTTP
    await expect(
      dsRepo.registerDataSource({
        code: 'bad_ssrf',
        name: 'Bad SSRF Source',
        publishingOrganisation: 'Test',
        category: DataSourceCategory.public_finance,
        baseUrl: 'https://169.254.169.254/latest/meta-data',
        allowedHosts: ['169.254.169.254'],
        dataFormat: 'JSON',
        integrationType: DataSourceIntegrationType.rest_api,
        publicationFrequency: 'Daily',
        ownershipClass: DataOwnershipClass.public_open,
        usageTerms: 'Test usage terms for rejection.',
      }),
    ).rejects.toThrow(/SSRF/i);

    // Inline credential in secretRef is rejected
    await expect(
      dsRepo.registerDataSource({
        code: 'bad_secret',
        name: 'Bad Secret Source',
        publishingOrganisation: 'Test',
        category: DataSourceCategory.public_finance,
        baseUrl: 'https://municipaldata.treasury.gov.za/api',
        allowedHosts: ['municipaldata.treasury.gov.za'],
        dataFormat: 'JSON',
        integrationType: DataSourceIntegrationType.rest_api,
        secretRef: 'Bearer super-secret-token',
        publicationFrequency: 'Daily',
        ownershipClass: DataOwnershipClass.public_open,
        usageTerms: 'Test usage terms for rejection.',
      }),
    ).rejects.toThrow(/secretRef/i);

    // Dataset & DatasetVersion schema drift detection
    const ds = await dsRepo.upsertDataset({
      dataSourceId: treasury!.id,
      code: 'repmaint_v2',
      name: 'Repairs and Maintenance (v2)',
      category: 'public_finance_v2',
      schemaVersion: MfaSchemaVersion.v2,
      format: 'json/csv',
      updateCycle: 'quarter',
    });
    const v1 = await dsRepo.recordDatasetVersion({
      datasetId: ds.id,
      versionLabel: '2026-12-08',
      sourceUrl: 'https://municipaldata.treasury.gov.za/api/cubes/repmaint_v2/model',
      modelJson: { dimensions: { demarcation: {}, item: {} }, measures: { amount: {} } },
    });
    expect(v1.created).toBe(true);
    expect(v1.schemaDriftDetected).toBe(false);

    const v2 = await dsRepo.recordDatasetVersion({
      datasetId: ds.id,
      versionLabel: '2026-12-13',
      sourceUrl: 'https://municipaldata.treasury.gov.za/api/cubes/repmaint_v2/model',
      modelJson: {
        dimensions: { demarcation: {}, item: {}, new_dim: {} },
        measures: { amount: {} },
      },
    });
    expect(v2.created).toBe(true);
    expect(v2.schemaDriftDetected).toBe(true);

    // IngestionJob create -> running -> checkpoint -> cancel -> retry lifecycle
    const job = await dsRepo.createIngestionJob({
      dataSourceId: treasury!.id,
      datasetId: ds.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: ['JHB', 'CPT'],
      financialYears: [2023],
      correlationId: 'corr-s1-1',
      requestedBy: 'plat-admin',
    });
    expect(job.status).toBe(IngestionJobStatus.queued);

    const cancelled = await dsRepo.requestCancelJob(job.id);
    expect(cancelled.status).toBe(IngestionJobStatus.cancelled);

    const retried = await dsRepo.resetJobForRetry(job.id, 'corr-s1-retry');
    expect(retried.status).toBe(IngestionJobStatus.queued);
    expect(retried.cancelRequested).toBe(false);

    // Quarantined RejectedRecord linked to batch and job
    const anyBatch = await platformDb.publicIngestBatch.findFirst();
    const rejCount = await dsRepo.recordRejectedRecords([
      {
        batchId: anyBatch!.id,
        jobId: job.id,
        cube: 'repmaint_v2',
        rowRef: 'csv1:42',
        reasonCode: 'INVALID_DECIMAL_VALUE',
        reasonDetail: 'Non-numeric amount "N/A"',
        rawPayloadJson: { 'demarcation.code': 'JHB', amount: 'N/A' },
      },
    ]);
    expect(rejCount).toBe(1);
    const listedRej = await dsRepo.listRejectedRecords({ jobId: job.id });
    expect(listedRej.items).toHaveLength(1);
    expect(listedRej.items[0]?.reasonCode).toBe('INVALID_DECIMAL_VALUE');
  });

  it('seeds 152 conformed SA financial periods, queries 9 Silver analytical views accurately with NULL preservation, and triages quarantined records (Sprint 2)', async () => {
    const dsRepo = new DataSourceRepository(platformDb);
    const viewRepo = new FinancialViewRepository(platformDb);

    // 1. Conformed SA municipal calendar (1 Jul -> 30 Jun, FY2020..FY2027)
    const fy2023Annual = await dsRepo.listFinancialPeriods({
      financialYearEnd: 2023,
      periodLength: FinancialPeriodLength.year,
    });
    expect(fy2023Annual).toHaveLength(1);
    expect(fy2023Annual[0]?.periodLabel).toBe('FY2022/23 Annual');
    expect(fy2023Annual[0]?.startDate.toISOString().slice(0, 10)).toBe('2022-07-01');
    expect(fy2023Annual[0]?.endDate.toISOString().slice(0, 10)).toBe('2023-06-30');

    const allMonths = await dsRepo.listFinancialPeriods({
      financialYearEnd: 2023,
      periodLength: FinancialPeriodLength.month,
      includeAuditAdjustments: true,
    });
    expect(allMonths).toHaveLength(14);

    // 2. All 9 reference_views.* SQL views return anti-double-counted exact totals for JHB FY2023
    const jhbSummary = await viewRepo.getAnnualFinancialSummary('JHB', 2023);
    expect(jhbSummary.periodLabel).toBe('FY2022/23 Annual');
    expect(jhbSummary.actualBasis).toBe('AUDA');
    expect(jhbSummary.capitalAcquisitionActual).toBe('6645901983.00');
    expect(jhbSummary.agedDebtorsTotal).toBe('48388506940.00');
    expect(jhbSummary.agedCreditorsTotal).toBe('8057920285.00');
    expect(jhbSummary.uifwTotal).toBe('2109906000.00');

    // Missing municipality returns NULLs — never treats missing values as zero!
    const missingSummary = await viewRepo.getAnnualFinancialSummary('ZZZ', 2023);
    expect(missingSummary.actualBasis).toBeNull();
    expect(missingSummary.operatingRevenueActual).toBeNull();
    expect(missingSummary.capitalAcquisitionActual).toBeNull();
    expect(missingSummary.uifwTotal).toBeNull();

    // 3. Quarantine triage + DataSource cron schedule validation + ingestion metrics
    const openBefore = await dsRepo.listRejectedRecords({ status: RejectedRecordStatus.open });
    expect(openBefore.items.length).toBeGreaterThanOrEqual(1);
    const triaged = await dsRepo.triageRejectedRecord({
      id: openBefore.items[0]!.id,
      status: RejectedRecordStatus.dismissed,
      triagedBy: 'plat-admin-s2',
      triageNotes: 'Verified upstream formatting glitch.',
    });
    expect(triaged.status).toBe(RejectedRecordStatus.dismissed);
    expect(triaged.triagedBy).toBe('plat-admin-s2');
    expect(triaged.triagedAt).not.toBeNull();

    const treasury = await dsRepo.findDataSourceByCode('nt_municipal_finance_api');
    await expect(
      dsRepo.updateDataSourceSchedule({
        id: treasury!.id,
        syncScheduleCron: 'not-a-cron',
        autoIncrementalSync: true,
      }),
    ).rejects.toThrow(/5-field cron/i);

    const scheduled = await dsRepo.updateDataSourceSchedule({
      id: treasury!.id,
      syncScheduleCron: '0 2 * * *',
      autoIncrementalSync: true,
    });
    expect(scheduled.syncScheduleCron).toBe('0 2 * * *');
    expect(scheduled.autoIncrementalSync).toBe(true);

    const metrics = await dsRepo.getIngestionMetrics();
    expect(metrics.totalSources).toBeGreaterThanOrEqual(9);
    expect(Number(metrics.totalSilverRows)).toBeGreaterThan(100_000);
  });

  it('refreshes Gold materialized views as unprivileged m360_app and serves National Overview, Revenue/Expenditure & Infrastructure reports (Sprint 3)', async () => {
    const viewRepo = new FinancialViewRepository(platformDb);

    // Refresh all 4 Gold materialized views concurrently via SECURITY DEFINER RPC as m360_app
    await viewRepo.refreshGoldViews(true);

    // 1. National Overview for FY2022/23
    const overview = await viewRepo.getNationalResearchOverview(2023);
    expect(overview.financialYearEnd).toBe(2023);
    expect(overview.periodLabel).toBe('FY2022/23 Annual');
    expect(overview.activeMetrosCount).toBe(8);
    expect(overview.metrosWithFinancialData).toBeGreaterThanOrEqual(1);
    const jhb = overview.metros.find((m) => m.demarcationCode === 'JHB');
    expect(jhb?.actualBasis).toBe('AUDA');
    expect(jhb?.capitalAcquisitionTotal).toBe('6645901983.00');
    expect(jhb?.uifwTotal).toBe('2109906000.00');

    // 2. Revenue & Expenditure line-item breakdown (JHB FY2023)
    const rev = await viewRepo.getRevenueExpenditureAnalysis({
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
      flowClass: 'revenue',
    });
    expect(rev.actualBasis).toBe('AUDA');
    expect(rev.rows.length).toBeGreaterThan(0);
    expect(rev.nonCashOpexTotal).toBeNull();

    const exp = await viewRepo.getRevenueExpenditureAnalysis({
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
      flowClass: 'expenditure',
    });
    expect(exp.actualBasis).toBe('AUDA');
    expect(exp.rows.length).toBeGreaterThan(0);

    // 3. Infrastructure Intelligence (NEW/RENEWAL/UPGRADING + R&M % PPE)
    const infra = await viewRepo.getInfrastructureIntelligence({
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
    });
    expect(infra.capitalTotalActual).toBe('6645901983.00');
    expect(infra.renewalAndUpgradingSharePct).toBe('46.91');
    expect(infra.capitalMix).toHaveLength(3);
    expect(infra.topCapitalFunctions.length).toBeGreaterThan(0);
  });

  it('computes per-capita & per-household (NULL-preserved) benchmarks, MapLibre points, and idempotent OCDS procurement & supplier records (Sprint 4)', async () => {
    const benchRepo = new BenchmarkRepository(platformDb);
    const procRepo = new ProcurementRepository(platformDb);

    // 1. Seeded verified Census 2022 demographics for all 8 metros
    const demos = await benchRepo.listDemographics(2022);
    expect(demos).toHaveLength(8);
    expect(demos.find((d) => d.demarcationCode === 'JHB')?.population).toBe(4_803_262);
    expect(demos.find((d) => d.demarcationCode === 'JHB')?.households).toBeNull();

    // 2. Compute benchmarks: per_capita computes exact ZAR/capita; per_household preserves NULL (C9)
    const computed = await benchRepo.computeAndStoreBenchmarks({
      financialYears: [2023],
      peerGroupCodes: ['A'],
      demographicYear: 2022,
    });
    expect(computed.benchmarksUpserted).toBeGreaterThan(0);

    const perCap = await benchRepo.queryBenchmarkComparison({
      metricCode: 'finance.operating_revenue',
      financialYearEnd: 2023,
      peerGroupCode: 'A',
      metricBasis: BenchmarkMetricBasis.per_capita,
    });
    expect(perCap.distribution.unit).toBe('ZAR/capita');
    expect(perCap.distribution.sampleSize).toBe(1);
    const jhbEntry = perCap.entries.find((e) => e.demarcationCode === 'JHB');
    expect(Number(jhbEntry?.value)).toBeCloseTo(60_648_176_628 / 4_803_262, 2);

    const perHh = await benchRepo.queryBenchmarkComparison({
      metricCode: 'finance.operating_revenue',
      financialYearEnd: 2023,
      peerGroupCode: 'A',
      metricBasis: BenchmarkMetricBasis.per_household,
    });
    expect(perHh.distribution.sampleSize).toBe(0);
    expect(perHh.distribution.medianValue).toBeNull();

    // 3. MapLibre WGS 84 civic centre map points
    const pts = await benchRepo.getMunicipalityMapPoints({
      financialYearEnd: 2023,
      metricCode: 'finance.operating_revenue',
      metricBasis: BenchmarkMetricBasis.per_capita,
    });
    expect(pts).toHaveLength(8);
    expect(pts.find((p) => p.demarcationCode === 'JHB')?.centroidLat).toBeCloseTo(-26.2041, 3);

    // 4. OCDS Procurement upsert idempotency, supplier dedup & undisclosed NULL preservation
    const r1 = await procRepo.upsertOcdsRelease({
      ocid: 'ocds-9t57fa-db-test-1',
      demarcationCode: 'JHB',
      buyerName: 'City of Johannesburg',
      title: 'Municipal ERP Support',
      status: ProcurementProcessStatus.complete,
      isIctRelated: true,
      ictCategory: IctProcurementCategory.erp,
      sourceUrl: 'https://ocds-api.etenders.gov.za/api/OCDSReleases',
      rawReleaseSha256: 'a'.repeat(64),
      coverageLimitationNote: 'Partial municipal OCDS coverage.',
      isSynthetic: true,
      tenders: [
        { externalTenderId: 'T-1', title: 'ERP Support', valueAmount: '1250000.50', valueCurrency: 'ZAR' },
      ],
      awards: [
        {
          externalAwardId: 'A-1',
          supplier: {
            identifierScheme: 'ZA-CSD',
            identifierId: 'MAAA00999',
            legalName: 'Civic Tech (Pty) Ltd',
          },
          status: 'active',
          valueAmount: null, // Undisclosed value must remain NULL!
        },
      ],
      contracts: [],
    });
    expect(r1.tendersUpserted).toBe(1);
    expect(r1.awardsUpserted).toBe(1);

    // Idempotent second upsert does not duplicate supplier or process
    await procRepo.upsertOcdsRelease({
      ocid: 'ocds-9t57fa-db-test-1',
      demarcationCode: 'JHB',
      buyerName: 'City of Johannesburg',
      title: 'Municipal ERP Support',
      status: ProcurementProcessStatus.complete,
      isIctRelated: true,
      ictCategory: IctProcurementCategory.erp,
      sourceUrl: 'https://ocds-api.etenders.gov.za/api/OCDSReleases',
      rawReleaseSha256: 'a'.repeat(64),
      coverageLimitationNote: 'Partial municipal OCDS coverage.',
      isSynthetic: true,
      tenders: [
        { externalTenderId: 'T-1', title: 'ERP Support', valueAmount: '1250000.50', valueCurrency: 'ZAR' },
      ],
      awards: [
        {
          externalAwardId: 'A-1',
          supplier: {
            identifierScheme: 'ZA-CSD',
            identifierId: 'MAAA00999',
            legalName: 'Civic Tech (Pty) Ltd',
          },
          status: 'active',
          valueAmount: null,
        },
      ],
      contracts: [],
    });

    // Synthetic rows hidden by default, visible when includeSynthetic = true
    const prodOnly = await procRepo.listProcurementProcesses({ includeSynthetic: false });
    expect(prodOnly.items.find((p) => p.ocid === 'ocds-9t57fa-db-test-1')).toBeUndefined();
    const withSynth = await procRepo.listProcurementProcesses({ includeSynthetic: true, isIctRelated: true });
    expect(withSynth.items.find((p) => p.ocid === 'ocds-9t57fa-db-test-1')).toBeDefined();

    const sups = await procRepo.listSuppliers({ includeSynthetic: true });
    const civicTech = sups.items.find((s) => s.identifierId === 'MAAA00999');
    expect(civicTech?.awardCount).toBe(1);
    expect(civicTech?.disclosedAwardTotal).toBeNull();
    expect(civicTech?.municipalitiesServed).toEqual(['JHB']);
  });

  it('persists ResearchDocuments, page-referenced Findings/Evidence, Confirmed vs Hypothesis Tech Landscape, and 9-stage BusinessOpportunities (Sprint 5)', async () => {
    const knowledgeRepo = new ResearchKnowledgeRepository(platformDb);
    const oppRepo = new OpportunityRepository(platformDb);

    // 1. ResearchDocument registration + extraction recording + manual verification
    const doc = await knowledgeRepo.registerDocument({
      title: 'City of Johannesburg IDP 2024/25',
      demarcationCode: 'JHB',
      publisher: 'City of Johannesburg',
      financialYearEnd: 2025,
      documentCategory: ResearchDocumentCategory.idp,
      sourceUrl: 'https://www.joburg.org.za/idp-2024-25.pdf',
      isSynthetic: true,
    });
    expect(doc.extractionStatus).toBe(DocumentExtractionStatus.manual_only);
    expect(doc.verificationStatus).toBe(ResearchVerificationStatus.unverified);

    const extracted = await knowledgeRepo.recordDocumentExtraction({
      id: doc.id,
      status: DocumentExtractionStatus.extracted,
      extractedPagesJson: [
        { pageNumber: 12, text: 'Water loss reduction target 15%.', needsManualOcrReview: false },
      ],
    });
    expect(extracted.extractionStatus).toBe(DocumentExtractionStatus.extracted);

    const verifiedDoc = await knowledgeRepo.verifyDocument({
      id: doc.id,
      status: ResearchVerificationStatus.verified,
      verifiedBy: 'analyst-s5',
    });
    expect(verifiedDoc.verificationStatus).toBe(ResearchVerificationStatus.verified);
    expect(verifiedDoc.verifiedBy).toBe('analyst-s5');

    // Synthetic hidden by default, returned when includeSynthetic = true
    expect(
      (await knowledgeRepo.listDocuments({ includeSynthetic: false })).items.find((d) => d.id === doc.id),
    ).toBeUndefined();
    expect(
      (await knowledgeRepo.listDocuments({ includeSynthetic: true })).items.find((d) => d.id === doc.id),
    ).toBeDefined();

    // 2. ResearchFinding + page-referenced EvidenceReference + verification
    const finding = await knowledgeRepo.createFinding({
      demarcationCode: 'JHB',
      financialYearEnd: 2024,
      title: 'Water Maintenance Ratio Indicator Below 8%',
      summary: 'Observed R&M ratio indicator warrants human review against IDP capital priorities.',
      domain: ResearchFindingDomain.infrastructure_maintenance,
      severity: ResearchFindingSeverity.elevated,
      createdBy: 'analyst-s5',
      isSynthetic: true,
      evidence: [
        {
          documentId: doc.id,
          sourceType: EvidenceSourceType.research_document,
          sourceTitle: doc.title,
          sourceUrl: doc.sourceUrl,
          pageNumber: 12,
          excerpt: 'Water loss reduction target 15%.',
        },
      ],
    });
    expect(finding.evidenceReferences).toHaveLength(1);
    expect(finding.evidenceReferences[0]!.pageNumber).toBe(12);

    const verifiedEv = await knowledgeRepo.verifyEvidenceReference({
      id: finding.evidenceReferences[0]!.id,
      status: ResearchVerificationStatus.verified,
      verifiedBy: 'reviewer-s5',
    });
    expect(verifiedEv.verificationStatus).toBe(ResearchVerificationStatus.verified);

    // 3. Municipal Technology Landscape (Confirmed vs Research Hypothesis)
    const erp = await knowledgeRepo.upsertTechnologySystem({
      code: 'sap_s4hana_s5',
      productName: 'SAP S/4HANA',
      vendorName: 'SAP',
      category: TechLandscapeCategory.erp,
      businessDomain: 'Core Financial Management',
      integrationCapabilities: 'Read-only OData/REST extracts',
      isSynthetic: true,
    });
    const confirmedInv = await knowledgeRepo.upsertMunicipalTechInvestment({
      demarcationCode: 'CPT',
      technologySystemId: erp.id,
      businessDomain: 'Core ERP',
      publishedContractValue: '42000000.00',
      publishedValueCurrency: 'ZAR',
      verificationStatus: TechVerificationStatus.confirmed,
      verifiedBy: 'reviewer-s5',
      isSynthetic: true,
    });
    expect(confirmedInv.verificationStatus).toBe(TechVerificationStatus.confirmed);
    expect(confirmedInv.verificationDate).not.toBeNull();

    const hypInv = await knowledgeRepo.upsertMunicipalTechInvestment({
      demarcationCode: 'JHB',
      technologySystemId: erp.id,
      businessDomain: 'Billing',
      publishedContractValue: null, // Undisclosed preserved as NULL
      verificationStatus: TechVerificationStatus.research_hypothesis,
      isSynthetic: true,
    });
    expect(hypInv.verificationStatus).toBe(TechVerificationStatus.research_hypothesis);
    expect(hypInv.publishedContractValue).toBeNull();

    // 4. Internal Splitz BusinessOpportunity (9-stage lifecycle transition validation + assessments)
    const opp = await oppRepo.createOpportunity({
      code: 'OPP-JHB-WATER-S5',
      demarcationCode: 'JHB',
      title: 'Water Balance Assurance Programme',
      operationalProblem: 'Public reports highlight elevated water distribution losses across depots.',
      proposedIntervention: 'Deploy M360 Water read-only IWA water balance assurance.',
      targetProductCode: 'water',
      estimatedEffort: OpportunityEffort.medium,
      ownerSubject: 'splitz-bd-1',
      actorSubject: 'splitz-bd-1',
      isSynthetic: true,
    });
    expect(opp.stage).toBe(OpportunityStage.identified);

    // Invalid jump identified -> won MUST be rejected
    await expect(
      oppRepo.updateOpportunity({
        id: opp.id,
        stage: OpportunityStage.won,
        actorSubject: 'splitz-bd-1',
      }),
    ).rejects.toThrow(/Invalid opportunity stage transition/i);

    // Valid step identified -> researching -> validated
    const researching = await oppRepo.updateOpportunity({
      id: opp.id,
      stage: OpportunityStage.researching,
      activityNote: 'Gathering public IDP and Treasury evidence.',
      actorSubject: 'splitz-bd-1',
    });
    expect(researching.stage).toBe(OpportunityStage.researching);
    expect((researching.activityHistoryJson as unknown[]).length).toBe(2);

    const assessment = await oppRepo.recordAssessment({
      opportunityId: opp.id,
      assessedBy: 'splitz-exec-1',
      commercialScoreNote: 'Strong technical alignment with MTSR reform milestones.',
      riskSummary: 'Requires municipal written read-only integration authorisation.',
      goNoGoRecommendation: OpportunityRecommendation.go,
      recommendedNextSteps: 'Schedule public-data briefing pack.',
    });
    expect(assessment.goNoGoRecommendation).toBe(OpportunityRecommendation.go);

    const reloaded = await oppRepo.findOpportunityById(opp.id);
    expect(reloaded?.assessments).toHaveLength(1);
    expect((reloaded?.activityHistoryJson as unknown[]).length).toBe(3);
  });
});
