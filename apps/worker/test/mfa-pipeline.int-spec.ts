import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  BenchmarkMetricBasis,
  BenchmarkRepository,
  createPlatformClient,
  createTenantClient,
  DataSourceRepository,
  DEMO_TENANTS,
  DocumentExtractionStatus,
  ExportFormat,
  ExportJobRepository,
  ExportJobStatus,
  IngestionImportMode,
  ProcurementRepository,
  ResearchDocumentCategory,
  ResearchKnowledgeRepository,
  withTenant,
  type PlatformClient,
  type TenantClient,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { PublicBronzeStorage, TenantObjectStorage, type TenantStorageOptions } from '@m360/storage';
import type { PinoLogger } from 'nestjs-pino';

import { OcdsProcurementClient, type OcdsReleasePackageRaw } from '../src/adapters/ocds-procurement.client';
import { Md5ChecksumMismatchError, MunicipalFinanceApiClient } from '../src/adapters/public-mfa.client';
import { DataSourceSyncService } from '../src/services/data-source-sync.service';
import { MfaPipelineService } from '../src/services/mfa-pipeline.service';
import { MfaValidationService } from '../src/services/mfa-validation.service';
import { ProcurementSyncService } from '../src/services/procurement-sync.service';
import { ResearchDocumentExtractorService } from '../src/services/research-document-extractor.service';
import { ResearchExportService } from '../src/services/research-export.service';
import { ResearchIndicatorService } from '../src/services/research-indicator.service';
import { WorkerDatabaseService } from '../src/services/worker-database.service';

const TENANT_A = DEMO_TENANTS[0];

interface JhbFixture {
  sourceUrl: string;
  sourceLastUpdated: string;
  expectedTotals: Record<string, string>;
  cubes: Record<string, Record<string, unknown>[]>;
}

function createInMemoryS3Client(): NonNullable<TenantStorageOptions['client']> {
  const store = new Map<string, Buffer>();
  return {
    send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand' || name === 'CreateBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        const key = String(cmd.input['Key']);
        const body = cmd.input['Body'];
        store.set(key, Buffer.isBuffer(body) ? body : Buffer.from(body as Uint8Array));
        return Promise.resolve({});
      }
      if (name === 'GetObjectCommand') {
        const buf = store.get(String(cmd.input['Key']));
        return Promise.resolve(
          buf ? { Body: { transformToByteArray: () => Promise.resolve(Uint8Array.from(buf)) } } : {},
        );
      }
      return Promise.resolve({});
    },
    destroy: () => undefined,
  } as unknown as NonNullable<TenantStorageOptions['client']>;
}

describe('Phase 2 M360 Research end-to-end Bronze -> Silver -> DQ -> Gold -> Reconciliation -> Export (integration)', () => {
  let db: PlatformTestDatabase;
  let platformDb: PlatformClient;
  let tenantApp: TenantClient;
  let workerDb: WorkerDatabaseService;

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    process.env['TENANT_POOL_DATABASE_URL'] = db.tenantAppUrl;
    platformDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });
    workerDb = new WorkerDatabaseService({
      environment: 'test',
      logLevel: 'silent',
      valkey: { host: '127.0.0.1', port: 6379, password: 'x' },
      concurrency: 2,
      database: { platformUrl: db.appUrl, poolMax: 4 },
      outbox: { pollIntervalMs: 0, batchSize: 50 },
      metricsPort: 0,
      smtp: { enabled: false, host: '127.0.0.1', port: 36026, from: 'noreply@m360.invalid' },
      s3: {
        endpoint: 'http://127.0.0.1:36333',
        region: 'af-south-1',
        bucket: 'm360-evidence',
        bronzeBucket: 'm360-bronze',
        accessKeyId: 'm360-local',
        secretAccessKey: 'm360-local',
      },
      mfa: {
        baseUrl: 'https://municipaldata.treasury.gov.za/api',
        maxConcurrency: 2,
        userAgent: 'Municipal360-Research/1.0',
      },
    });
  });

  afterAll(async () => {
    await workerDb.onApplicationShutdown();
    await Promise.all([platformDb.$disconnect(), tenantApp.$disconnect()]);
    await db.stop();
  });

  it('extracts JHB FY2023 fixture into Bronze, loads Silver via COPY, validates Q1-Q9, computes all 8 Gold indicators, reconciles to source, and builds CSV & XLSX exports', async () => {
    const fixturePath = resolve(
      __dirname,
      '..',
      '..',
      '..',
      'packages',
      'database',
      'test',
      'fixtures',
      'mfa',
      'jhb-fy2023.json',
    );
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as JhbFixture;

    // Mock upstream fetch serving the committed official National Treasury JHB FY2023 fixture.
    let tamperRemote = false;
    const mockFetch = ((url: string) => {
      const mCube = /\/cubes\/([^/]+)\/(model|facts|aggregate)/.exec(url);
      const cube = mCube?.[1] ?? '';
      const op = mCube?.[2] ?? '';

      if (op === 'model') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              model: {
                name: cube,
                label: cube,
                update_cycle: cube === 'uifwexp' || cube === 'audit_opinions' ? 'year' : 'quarter',
                last_updated: fixture.sourceLastUpdated,
                dimensions: { demarcation: {} },
                measures: { amount: {} },
              },
            }),
        } as unknown as Response);
      }

      if (op === 'facts') {
        const rows = fixture.cubes[cube] ?? [];
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              page: 1,
              page_size: 10_000,
              total_fact_count: rows.length,
              data: rows,
            }),
        } as unknown as Response);
      }

      if (op === 'aggregate') {
        const expected = Number(fixture.expectedTotals['incexpLineItemSum']);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              cells: [],
              summary: { 'amount.sum': tamperRemote ? expected + 5_000 : expected },
              total_cell_count: 1,
            }),
        } as unknown as Response);
      }

      return Promise.resolve({ ok: false, status: 404, headers: new Headers() } as unknown as Response);
    }) as unknown as typeof fetch;

    const apiClient = new MunicipalFinanceApiClient({
      baseUrl: 'https://municipaldata.treasury.gov.za/api',
      fetchImpl: mockFetch,
    });
    const fakeS3 = createInMemoryS3Client();
    const bronzeStorage = new PublicBronzeStorage({ bucket: 'm360-bronze', client: fakeS3 });
    const tenantStorage = new TenantObjectStorage({ bucket: 'm360-evidence', client: fakeS3 });
    const logger = {
      setContext: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    } as unknown as PinoLogger;

    const validationSvc = new MfaValidationService(workerDb);
    const pipelineSvc = new MfaPipelineService(logger, workerDb, apiClient, bronzeStorage, validationSvc);
    const indicatorSvc = new ResearchIndicatorService(workerDb, apiClient);
    const exportSvc = new ResearchExportService(workerDb, tenantStorage);

    const cubesToRun = [
      'incexp_v2',
      'capital_v2',
      'repmaint_v2',
      'financial_position_v2',
      'cflow_v2',
      'aged_debtor_v2',
      'aged_creditor_v2',
      'grants_v2',
      'uifwexp',
      'audit_opinions',
    ];

    for (const cube of cubesToRun) {
      const ext = await pipelineSvc.extractCubeSliceToBronze({
        cube,
        financialYearEnd: 2023,
        demarcationCode: 'JHB',
        correlationId: 'corr-e2e-mfa-1',
      });
      expect(ext.alreadyLanded).toBe(false);
      expect(ext.pagesWritten).toBe(1);

      const loaded = await pipelineSvc.loadBatchBronzeToSilver(ext.batchId);
      expect(loaded.rowsLoaded).toBeGreaterThan(0);
      if (cube !== 'audit_opinions') {
        expect(loaded.dqChecksRecorded).toBeGreaterThan(0);
      }

      // Second extract for same snapshot is idempotent (alreadyLanded = true).
      const ext2 = await pipelineSvc.extractCubeSliceToBronze({
        cube,
        financialYearEnd: 2023,
        demarcationCode: 'JHB',
        correlationId: 'corr-e2e-mfa-2',
      });
      expect(ext2.alreadyLanded).toBe(true);
    }

    // Compute all 10 versioned Gold indicators & refresh Gold materialized views
    const computed = await indicatorSvc.computeIndicators({
      demarcationCodes: ['JHB'],
      financialYears: [2023],
    });
    expect(computed.municipalitiesProcessed).toBe(1);
    expect(computed.valuesUpserted).toBe(10);
    expect(computed.goldViewsRefreshed).toBe(true);

    const refreshed = await indicatorSvc.refreshGoldViews(true);
    expect(refreshed.concurrently).toBe(true);
    expect(refreshed.views).toHaveLength(4);

    const values = await platformDb.researchIndicatorValue.findMany({
      where: { demarcationCode: 'JHB', financialYearEnd: 2023 },
      include: { indicatorVersion: { include: { definition: true } } },
    });
    const valByCode = new Map(values.map((v) => [v.indicatorVersion.definition.code, v]));

    // Verify exact R&M as % of PPE + Investment Property: 1,489,850,768 / 85,789,918,474 * 100 = 1.7366%
    expect(valByCode.get('research.repairs_maintenance_pct_ppe')?.value?.toFixed(2)).toBe('1.74');
    expect(valByCode.get('research.repairs_maintenance_pct_ppe')?.valueBasis).toBe('AUDA');
    // Verify exact UIFW Total = 2,109,906,000.00
    expect(valByCode.get('research.uifw_expenditure_total')?.value?.toFixed(2)).toBe('2109906000.00');
    // Verify Aged Creditors > 30 days %: (8,057,920,285 - 7,214,363,996) / 8,057,920,285 * 100 = 10.47%
    expect(valByCode.get('research.aged_creditors_over_30_pct')?.value?.toFixed(2)).toBe('10.47');
    // Verify Sprint 3 Indicator #9: Capital Renewal & Upgrading Share % = 3,117,909,457 / 6,645,901,983 = 46.91%
    expect(valByCode.get('research.capital_renewal_upgrading_share_pct')?.value?.toFixed(2)).toBe('46.91');
    // Verify Sprint 3 Indicator #10: Operating Surplus / (Deficit) Margin % = -369,566,542 / 60,648,176,628 = -0.61%
    expect(valByCode.get('research.operating_surplus_margin_pct')?.value?.toFixed(2)).toBe('-0.61');
    // Verify Aged Debtors > 90 days % (non-zero, strictly < 100%)
    const adOver90 = Number(valByCode.get('research.aged_debtors_over_90_pct')?.value ?? 0);
    expect(adOver90).toBeGreaterThan(70);
    expect(adOver90).toBeLessThan(100);

    // Reconciliation gate: passes when matching National Treasury /aggregate, throws on breach!
    const reconOk = await indicatorSvc.reconcileMetrosAgainstSource({
      financialYearEnd: 2023,
      demarcationCodes: ['JHB'],
      toleranceRand: 1,
    });
    expect(reconOk.passed).toBe(true);
    expect(reconOk.entries[0]?.diffAmount).toBe('0.00');

    tamperRemote = true;
    await expect(
      indicatorSvc.reconcileMetrosAgainstSource({
        financialYearEnd: 2023,
        demarcationCodes: ['JHB'],
        toleranceRand: 1,
      }),
    ).rejects.toThrow(/reconciliation tolerance breach/i);

    // Export CSV and XLSX into tenant-isolated S3 storage (`tenants/<tenantId>/exports/...`)
    const exportRepo = new ExportJobRepository();
    for (const fmt of [ExportFormat.csv, ExportFormat.xlsx]) {
      const createdJob = await withTenant(tenantApp, TENANT_A.id, (tx) =>
        exportRepo.create(tx, {
          requestedBy: 'analyst-a',
          dataset: 'research_indicators',
          format: fmt,
          filterJson: { demarcationCodes: ['JHB'], financialYears: [2023] },
          correlationId: `corr-exp-${fmt}`,
        }),
      );
      const built = await exportSvc.executeExportJob(TENANT_A.id, createdJob.id);
      expect(built.rowCount).toBe(10);
      expect(built.storageKey).toBe(`tenants/${TENANT_A.id}/exports/${createdJob.id}.${fmt}`);

      const completedJob = await withTenant(tenantApp, TENANT_A.id, (tx) =>
        exportRepo.findById(tx, createdJob.id),
      );
      expect(completedJob?.status).toBe(ExportJobStatus.completed);
      expect(completedJob?.documentId).toBe(built.documentId);

      const bytes = await tenantStorage.getBytesByTenantKey(TENANT_A.id, built.storageKey);
      expect(bytes).not.toBeNull();
      if (fmt === ExportFormat.csv) {
        const csvText = bytes!.toString('utf8');
        expect(csvText).toContain('research.repairs_maintenance_pct_ppe');
        expect(csvText).toContain('National Treasury, Municipal Finance Data');
        expect(csvText).toContain('not endorsed or certified by National Treasury');
      } else {
        // XLSX is a ZIP archive starting with PK\x03\x04
        expect(bytes!.subarray(0, 2).toString('utf8')).toBe('PK');
      }
    }
  });

  it('discovers datasets & periods, blocks officials, runs bulk_csv streaming import with RejectedRecord quarantine, and prevents duplicates (Sprint 1)', async () => {
    const csvData = [
      'demarcation.code,item.code,item.return_form_structure,financial_year_end.year,period_length.length,financial_period.period,amount_type.code,amount',
      'CPT,6001,line_item,2024,year,2024,AUDA,1250000',
      'CPT,6002,line_item,2024,year,2024,AUDA,',
      'CPT,6003,line_item,2024,year,2024,AUDA,BAD_VAL',
    ].join('\n');

    const mockFetch = ((url: string) => {
      if (url.endsWith('/cubes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: [
                { name: 'repmaint_v2', label: 'Repairs and Maintenance (v2)' },
                { name: 'officials', label: 'Municipal Officials' },
              ],
            }),
        } as unknown as Response);
      }
      if (url.includes('/repmaint_v2/model')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              model: {
                name: 'repmaint_v2',
                label: 'Repairs and Maintenance (v2)',
                update_cycle: 'quarter',
                last_updated: '2026-12-10T09:00',
                dimensions: { demarcation: {}, item: {} },
                measures: { amount: {} },
              },
            }),
        } as unknown as Response);
      }
      if (url.includes('/members/item')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: [
                {
                  'item.code': '6001',
                  'item.label': 'Employee Related Costs',
                  'item.return_form_structure': 'line_item',
                },
                {
                  'item.code': '6002',
                  'item.label': 'Other Materials',
                  'item.return_form_structure': 'line_item',
                },
              ],
            }),
        } as unknown as Response);
      }
      if (url.includes('/aggregate')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              cells: [
                {
                  'financial_year_end.year': 2024,
                  'amount_type.code': 'AUDA',
                  'period_length.length': 'year',
                },
              ],
              summary: {},
              total_cell_count: 1,
            }),
        } as unknown as Response);
      }
      if (url.includes('format=csv')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: null,
          text: () => Promise.resolve(csvData),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const apiClient = new MunicipalFinanceApiClient({
      baseUrl: 'https://municipaldata.treasury.gov.za/api',
      allowedHosts: ['municipaldata.treasury.gov.za'],
      baseBackoffMs: 1,
      fetchImpl: mockFetch,
    });
    const s3 = createInMemoryS3Client();
    const bronze = new PublicBronzeStorage({
      bucket: 'm360-bronze',
      endpoint: 'http://127.0.0.1:36333',
      region: 'af-south-1',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      client: s3,
    });
    const validationSvc = new MfaValidationService(workerDb);
    const syncSvc = new DataSourceSyncService(workerDb, apiClient, bronze, validationSvc);

    const syncRes = await syncSvc.syncTreasuryCatalogue({
      dataSourceCode: 'nt_municipal_finance_api',
      datasetCodes: ['repmaint_v2'],
      discoverPeriods: true,
      syncMunicipalities: false,
      apiClientOverride: apiClient,
    });
    expect(syncRes.discoveredDatasets).toBe(2);
    expect(syncRes.syncedDatasets).toBe(1);
    expect(syncRes.blockedDatasets).toEqual(['officials']);

    const dsRepo = new DataSourceRepository(platformDb);
    const officialsDs = await dsRepo.findDatasetByCode('nt_municipal_finance_api', 'officials');
    expect(officialsDs?.isBlocked).toBe(true);
    expect(officialsDs?.enabled).toBe(false);

    const rmDs = await dsRepo.findDatasetByCode('nt_municipal_finance_api', 'repmaint_v2');
    expect(rmDs?.lastAvailablePeriod).toBe('FY2024');

    // Run bounded bulk_csv import job for CPT FY2024
    const job1 = await dsRepo.createIngestionJob({
      dataSourceId: rmDs!.dataSourceId,
      datasetId: rmDs!.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: ['CPT'],
      financialYears: [2024],
      correlationId: 'corr-csv-1',
      requestedBy: 'plat-admin',
    });
    const run1 = await syncSvc.runIngestionJob(job1.id, apiClient);
    expect(run1.status).toBe('completed');
    expect(run1.recordsExtracted).toBe(3);
    expect(run1.recordsLoaded).toBe(2);
    expect(run1.recordsRejected).toBe(1);

    // Missing value preserved as NULL (not 0), invalid decimal quarantined in reference.rejected_record
    const cptFacts = await platformDb.mfaFact.findMany({
      where: { cube: 'repmaint_v2', demarcationCode: 'CPT', financialYearEnd: 2024, supersededAt: null },
      orderBy: { itemCode: 'asc' },
    });
    expect(cptFacts).toHaveLength(2);
    expect(cptFacts[0]?.value?.toFixed(2)).toBe('1250000.00');
    expect(cptFacts[1]?.value).toBeNull();

    const rejected = await dsRepo.listRejectedRecords({ jobId: job1.id });
    expect(rejected.items).toHaveLength(1);
    expect(rejected.items[0]?.reasonCode).toBe('INVALID_DECIMAL_VALUE');

    // Repeating the same import produces zero duplicate Silver rows
    const job2 = await dsRepo.createIngestionJob({
      dataSourceId: rmDs!.dataSourceId,
      datasetId: rmDs!.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: ['CPT'],
      financialYears: [2024],
      correlationId: 'corr-csv-2',
      requestedBy: 'plat-admin',
    });
    const run2 = await syncSvc.runIngestionJob(job2.id, apiClient);
    expect(run2.status).toBe('completed');
    expect(run2.recordsLoaded).toBe(0);

    const cptFactsAfter = await platformDb.mfaFact.count({
      where: { cube: 'repmaint_v2', demarcationCode: 'CPT', financialYearEnd: 2024, supersededAt: null },
    });
    expect(cptFactsAfter).toBe(2);
  });

  it('recovers from mid-batch crash using checkpoints without re-fetching completed slices, detects incremental deltas, and enforces MD5 on bulk CSV archives (Sprint 2)', async () => {
    let failSecondSliceOnce = true;
    let slice1FetchCount = 0;
    let modelStamp = '2026-12-12T08:00';

    const bulkCsvContent = [
      'demarcation.code,item.code,item.return_form_structure,financial_year_end.year,period_length.length,financial_period.period,amount_type.code,amount',
      'ETH,6001,line_item,2024,year,2024,AUDA,777000',
      'WC011,6001,line_item,2024,year,2024,AUDA,111', // Non-target municipality ignored
    ].join('\n');
    const validMd5 = createHash('md5').update(bulkCsvContent, 'utf8').digest('hex');

    const mockFetch = ((url: string) => {
      if (url.endsWith('/cubes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ data: [{ name: 'repmaint_v2', label: 'Repairs and Maintenance (v2)' }] }),
        } as unknown as Response);
      }
      if (url.includes('/repmaint_v2/model')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              model: {
                name: 'repmaint_v2',
                label: 'Repairs and Maintenance (v2)',
                update_cycle: 'quarter',
                last_updated: modelStamp,
                dimensions: { demarcation: {}, item: {} },
                measures: { amount: {} },
              },
            }),
        } as unknown as Response);
      }
      if (url.includes('/members/item')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: [] }),
        } as unknown as Response);
      }
      if (url.includes('/aggregate')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ cells: [], summary: {}, total_cell_count: 0 }),
        } as unknown as Response);
      }
      if (url.includes('munimoney-media.openup.org.za')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: null,
          text: () => Promise.resolve(bulkCsvContent),
        } as unknown as Response);
      }
      if (url.includes('BUF')) {
        slice1FetchCount += 1;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              page: 1,
              page_size: 10,
              total_fact_count: 1,
              data: [
                {
                  'demarcation.code': 'BUF',
                  'item.code': '6001',
                  'item.return_form_structure': 'line_item',
                  'financial_year_end.year': 2024,
                  'period_length.length': 'year',
                  'financial_period.period': 2024,
                  'amount_type.code': 'AUDA',
                  amount: 550000,
                },
              ],
            }),
        } as unknown as Response);
      }
      if (url.includes('MAN')) {
        if (failSecondSliceOnce) {
          failSecondSliceOnce = false;
          return Promise.resolve({ ok: false, status: 400, headers: new Headers() } as unknown as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              page: 1,
              page_size: 10,
              total_fact_count: 1,
              data: [
                {
                  'demarcation.code': 'MAN',
                  'item.code': '6001',
                  'item.return_form_structure': 'line_item',
                  'financial_year_end.year': 2024,
                  'period_length.length': 'year',
                  'financial_period.period': 2024,
                  'amount_type.code': 'AUDA',
                  amount: 660000,
                },
              ],
            }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const apiClient = new MunicipalFinanceApiClient({
      baseUrl: 'https://municipaldata.treasury.gov.za/api',
      allowedHosts: ['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za'],
      baseBackoffMs: 1,
      fetchImpl: mockFetch,
    });
    const s3 = createInMemoryS3Client();
    const bronze = new PublicBronzeStorage({
      bucket: 'm360-bronze',
      endpoint: 'http://127.0.0.1:36333',
      region: 'af-south-1',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      client: s3,
    });
    const validationSvc = new MfaValidationService(workerDb);
    const syncSvc = new DataSourceSyncService(workerDb, apiClient, bronze, validationSvc);
    const dsRepo = new DataSourceRepository(platformDb);

    // 1. Mid-batch crash on slice 2 (MAN) -> slice 1 (BUF) checkpointed -> retry resumes without re-fetching BUF!
    const rmDs = await dsRepo.findDatasetByCode('nt_municipal_finance_api', 'repmaint_v2');
    const crashJob = await dsRepo.createIngestionJob({
      dataSourceId: rmDs!.dataSourceId,
      datasetId: rmDs!.id,
      importMode: IngestionImportMode.paginated_json,
      demarcationCodes: ['BUF', 'MAN'],
      financialYears: [2024],
      correlationId: 'corr-crash-1',
      requestedBy: 'plat-admin',
    });
    await expect(syncSvc.runIngestionJob(crashJob.id, apiClient)).rejects.toThrow(/HTTP 400/);

    const failedState = await dsRepo.findIngestionJobById(crashJob.id);
    expect(failedState?.status).toBe('failed');
    expect((failedState?.checkpointJson as { completedSlices?: string[] }).completedSlices).toEqual([
      '2024:BUF',
    ]);
    expect(slice1FetchCount).toBe(1);

    await dsRepo.resetJobForRetry(crashJob.id, 'corr-crash-retry');
    const resumed = await syncSvc.runIngestionJob(crashJob.id, apiClient);
    expect(resumed.status).toBe('completed');
    expect(slice1FetchCount).toBe(1); // BUF was skipped via checkpoint, NEVER re-fetched!

    // 2. Incremental delta sync: no-op when version unchanged; creates delta job when upstream last_updated changes
    const deltaNoOp = await syncSvc.runIncrementalDeltaSync({
      dataSourceCode: 'nt_municipal_finance_api',
      demarcationCodes: ['BUF'],
      financialYears: [2024],
      correlationId: 'corr-delta-1',
      apiClientOverride: apiClient,
    });
    // First time `2026-12-12T08:00` is seen -> 1 change detected
    expect(deltaNoOp.changedDatasets).toContain('repmaint_v2');

    // Mark that job completed, then run incremental delta again with SAME stamp -> 0 changes!
    await dsRepo.markJobFinished(deltaNoOp.jobsCreated[0]!, 'completed');
    const deltaUnchanged = await syncSvc.runIncrementalDeltaSync({
      dataSourceCode: 'nt_municipal_finance_api',
      demarcationCodes: ['BUF'],
      financialYears: [2024],
      correlationId: 'corr-delta-2',
      apiClientOverride: apiClient,
    });
    expect(deltaUnchanged.changedDatasets).toEqual([]);
    expect(deltaUnchanged.jobsCreated).toEqual([]);

    // Bump upstream stamp -> incremental delta detects the new DatasetVersion!
    modelStamp = '2026-12-13T18:00';
    const deltaChanged = await syncSvc.runIncrementalDeltaSync({
      dataSourceCode: 'nt_municipal_finance_api',
      demarcationCodes: ['BUF'],
      financialYears: [2024],
      correlationId: 'corr-delta-3',
      apiClientOverride: apiClient,
    });
    expect(deltaChanged.changedDatasets).toEqual(['repmaint_v2']);
    expect(deltaChanged.jobsCreated).toHaveLength(1);

    // 3. MD5-verified Bulk CSV Archive import (pass + tamper failure)
    const bulkRes = await syncSvc.runBulkArchiveImport({
      dataSourceCode: 'nt_municipal_finance_api',
      datasetCode: 'repmaint_v2',
      archiveUrl: 'https://munimoney-media.openup.org.za/media/bulk_downloads/repmaint_v2.csv',
      expectedMd5: validMd5,
      demarcationCodes: ['ETH'],
      financialYears: [2024],
      correlationId: 'corr-bulk-1',
      requestedBy: 'plat-admin',
      apiClientOverride: apiClient,
    });
    expect(bulkRes.computedMd5).toBe(validMd5);
    expect(bulkRes.totalScanned).toBe(2);
    expect(bulkRes.totalMatched).toBe(1);
    expect(bulkRes.recordsLoaded).toBe(1);

    await expect(
      syncSvc.runBulkArchiveImport({
        dataSourceCode: 'nt_municipal_finance_api',
        datasetCode: 'repmaint_v2',
        archiveUrl: 'https://munimoney-media.openup.org.za/media/bulk_downloads/repmaint_v2.csv',
        expectedMd5: 'f'.repeat(32),
        demarcationCodes: ['ETH'],
        financialYears: [2024],
        correlationId: 'corr-bulk-bad',
        requestedBy: 'plat-admin',
        apiClientOverride: apiClient,
      }),
    ).rejects.toThrow(Md5ChecksumMismatchError);
  });

  it('syncs OCDS 1.1 procurement releases idempotently, classifies ICT, deduplicates suppliers across metros, and computes Sprint 4 benchmarks (Sprint 4)', async () => {
    const ocdsPath = resolve(
      __dirname,
      '..',
      '..',
      '..',
      'packages',
      'database',
      'test',
      'fixtures',
      'ocds',
      'sa-metros-sample.json',
    );
    const ocdsFixture = JSON.parse(readFileSync(ocdsPath, 'utf8')) as OcdsReleasePackageRaw;

    const mockFetch = ((url: string) => {
      if (url.includes('/OCDSReleases')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(ocdsFixture),
        });
      }
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
    }) as unknown as typeof fetch;

    const ocdsClient = new OcdsProcurementClient({ fetchImpl: mockFetch, maxRetries: 1 });
    const workerDb = { getPlatformClient: () => platformDb } as unknown as WorkerDatabaseService;
    const procSync = new ProcurementSyncService(workerDb, ocdsClient);
    const indicatorSvc = new ResearchIndicatorService(
      workerDb,
      new MunicipalFinanceApiClient({ fetchImpl: mockFetch }),
    );

    const run1 = await procSync.syncFromOcdsApi({
      dateFrom: '2026-11-01',
      dateTo: '2026-12-13',
      pageSize: 50,
      maxPages: 1,
    });
    expect(run1.pagesFetched).toBe(1);
    expect(run1.releasesProcessed).toBe(4);
    expect(run1.ictMatches).toBe(3); // ERP (JHB), GIS (CPT), Cybersecurity SOC (ETH); NMA water works is non-ICT

    // Second identical sync is idempotent and deduplicates Ubuntu Civic Systems across JHB & ETH
    const run2 = await procSync.syncFromOcdsApi({
      dateFrom: '2026-11-01',
      dateTo: '2026-12-13',
      pageSize: 50,
      maxPages: 1,
    });
    expect(run2.releasesProcessed).toBe(4);

    const procRepo = new ProcurementRepository(platformDb);
    const sups = await procRepo.listSuppliers({ includeSynthetic: true });
    const ubuntu = sups.items.find((s) => s.identifierId === 'MAAA0010001');
    expect(ubuntu?.awardCount).toBe(2);
    expect(ubuntu?.municipalitiesServed).toEqual(['ETH', 'JHB']);
    expect(ubuntu?.disclosedAwardTotal).toBe('46250000.50'); // JHB disclosed + ETH undisclosed (NULL omitted, never 0)

    const benchRes = await indicatorSvc.computeBenchmarks({
      financialYears: [2023],
      peerGroupCodes: ['A'],
      demographicYear: 2022,
    });
    expect(benchRes.benchmarksUpserted).toBeGreaterThan(0);

    const benchRepo = new BenchmarkRepository(platformDb);
    const cmp = await benchRepo.queryBenchmarkComparison({
      metricCode: 'finance.operating_revenue',
      financialYearEnd: 2023,
      peerGroupCode: 'A',
      metricBasis: BenchmarkMetricBasis.per_capita,
    });
    expect(cmp.distribution.sampleSize).toBeGreaterThanOrEqual(1);
  });

  it('extracts page-referenced text from S3 Bronze research documents and flags scanned PDFs for manual OCR review (Sprint 5)', async () => {
    const bronzeStorage = new PublicBronzeStorage({
      bucket: 'm360-bronze',
      client: createInMemoryS3Client(),
    });
    const knowledgeRepo = new ResearchKnowledgeRepository(platformDb);
    const workerDb = { getPlatformClient: () => platformDb } as unknown as WorkerDatabaseService;
    const extractor = new ResearchDocumentExtractorService(workerDb, bronzeStorage);

    // 1. Multi-page text document stored in Bronze S3
    const receipt = await bronzeStorage.putResearchDocumentBytes(
      'JHB-2025',
      'idp-summary.txt',
      'Page one: City of Johannesburg Infrastructure Budget FY2024/25.\fPage two: Water and Sanitation capital allocation R1.2bn.',
      'text/plain',
    );
    const doc = await knowledgeRepo.registerDocument({
      title: 'JHB IDP Extract Test',
      demarcationCode: 'JHB',
      publisher: 'City of Johannesburg',
      financialYearEnd: 2025,
      documentCategory: ResearchDocumentCategory.idp,
      sourceUrl: 'https://www.joburg.org.za/idp-test.txt',
      storageKey: receipt.key,
      sha256: receipt.sha256,
      mimeType: 'text/plain',
      byteSize: receipt.bytes,
      isSynthetic: true,
    });

    const result = await extractor.extractDocument(doc.id);
    expect(result.status).toBe(DocumentExtractionStatus.extracted);
    expect(result.pageCount).toBe(2);
    expect(result.pagesNeedingOcrReview).toBe(0);

    const updated = await knowledgeRepo.findDocumentById(doc.id);
    expect(updated?.extractionStatus).toBe(DocumentExtractionStatus.extracted);
    expect(Array.isArray(updated?.extractedPagesJson)).toBe(true);
    expect((updated?.extractedPagesJson as { pageNumber: number }[])[1]?.pageNumber).toBe(2);

    // 2. Scanned/image-only PDF triggers needs_manual_review with OCR warning
    const scannedPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Length 12 >>\nstream\nBI ID EI\nendstream\nendobj\n%%EOF',
      'latin1',
    );
    const scanReceipt = await bronzeStorage.putResearchDocumentBytes(
      'JHB-2025',
      'scanned-audit.pdf',
      scannedPdf,
      'application/pdf',
    );
    const scanDoc = await knowledgeRepo.registerDocument({
      title: 'Scanned Audit Annexure',
      demarcationCode: 'JHB',
      publisher: 'AGSA',
      financialYearEnd: 2024,
      documentCategory: ResearchDocumentCategory.audit_report,
      sourceUrl: 'https://www.agsa.co.za/scanned-annexure.pdf',
      storageKey: scanReceipt.key,
      sha256: scanReceipt.sha256,
      mimeType: 'application/pdf',
      byteSize: scanReceipt.bytes,
      isSynthetic: true,
    });

    const scanResult = await extractor.extractDocument(scanDoc.id);
    expect(scanResult.status).toBe(DocumentExtractionStatus.extracted);
    expect(scanResult.pagesNeedingOcrReview).toBeGreaterThanOrEqual(1);
    expect(scanResult.warning).toMatch(/manual verification|sparse\/scanned/i);
  });

  it('builds 7-sheet Municipal Intelligence Executive Dossier XLSX and sectioned CSV with full provenance (Sprint 6)', async () => {
    const tenantStorage = new TenantObjectStorage({
      bucket: 'm360-evidence',
      client: createInMemoryS3Client(),
    });
    const workerDb = {
      getPlatformClient: () => platformDb,
      runInActiveTenant: <T>(
        tenantId: string,
        fn: (tx: Parameters<typeof withTenant>[2] extends (tx: infer X) => unknown ? X : never) => Promise<T>,
      ) => withTenant(tenantApp, tenantId, fn),
    } as unknown as WorkerDatabaseService;
    const exportRepo = new ExportJobRepository();
    const exportService = new ResearchExportService(workerDb, tenantStorage);

    for (const fmt of [ExportFormat.xlsx, ExportFormat.csv] as const) {
      const created = await withTenant(tenantApp, TENANT_A.id, (tx) =>
        exportRepo.create(tx, {
          requestedBy: 'analyst-s6',
          dataset: 'research_municipal_dossier',
          format: fmt,
          filterJson: { demarcationCode: 'JHB', financialYearEnd: 2023, includeSynthetic: true },
          correlationId: `corr-dossier-${fmt}`,
        }),
      );

      const built = await exportService.executeExportJob(TENANT_A.id, created.id);
      expect(built.sheetCount).toBe(7);
      expect(built.rowCount).toBeGreaterThan(10);

      const bytes = await tenantStorage.getBytesByTenantKey(TENANT_A.id, built.storageKey);
      expect(bytes).not.toBeNull();
      if (fmt === ExportFormat.xlsx) {
        expect(bytes!.subarray(0, 2).toString('utf8')).toBe('PK');
        expect(bytes!.byteLength).toBeGreaterThan(3_000);
      } else {
        const csv = bytes!.toString('utf8');
        expect(csv).toContain('=== Executive Summary ===');
        expect(csv).toContain('=== Financial Indicators ===');
        expect(csv).toContain('=== Peer Benchmarks ===');
        expect(csv).toContain('=== Procurement & Suppliers ===');
        expect(csv).toContain('=== Technology Landscape ===');
        expect(csv).toContain('=== Research Findings ===');
        expect(csv).toContain('not endorsed or certified by National Treasury');
      }
    }
  });
});
