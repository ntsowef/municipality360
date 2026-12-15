/**
 * Phase 2 Sprint 1 Live Demonstration CLI:
 * 1. Seeds the 9 authorised SA public data sources in `reference.data_source`.
 * 2. Discovers all 21 live cubes & financial periods from `https://municipaldata.treasury.gov.za/api`,
 *    persisting `reference.dataset` + `reference.dataset_version` (and marking `officials` POPIA-blocked).
 * 3. Runs a bounded live `bulk_csv` (streaming `csv-parse` + PostgreSQL `COPY`) `IngestionJob`
 *    for `repmaint_v2` across the 8 metropolitan municipalities for FY2023 & FY2024.
 * 4. Re-runs the same import to prove idempotent duplicate prevention (0 duplicate rows).
 */
import {
  createPlatformClient,
  DataSourceRepository,
  IngestionImportMode,
  METROS,
  seedResearchReferenceCatalogues,
} from '@m360/database';
import { PublicBronzeStorage } from '@m360/storage';

import { MunicipalFinanceApiClient } from '../adapters/public-mfa.client.js';
import { DataSourceSyncService } from '../services/data-source-sync.service.js';
import { MfaValidationService } from '../services/mfa-validation.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const platformUrl = process.env['PLATFORM_DATABASE_URL'];
  if (!platformUrl) throw new Error('PLATFORM_DATABASE_URL is required in .env');

  const apiClient = new MunicipalFinanceApiClient({
    baseUrl:
      process.env['MFA_API_BASE_URL'] ??
      process.env['MUNICIPAL_FINANCE_API_BASE'] ??
      'https://municipaldata.treasury.gov.za/api',
    allowedHosts: ['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za'],
    maxConcurrency: 2,
  });
  const bronze = new PublicBronzeStorage({
    bucket: process.env['S3_BRONZE_BUCKET'] ?? process.env['S3_BUCKET_BRONZE'] ?? 'm360-bronze',
    endpoint: process.env['S3_ENDPOINT'] ?? process.env['S3_ENDPOINT_URL'] ?? 'http://127.0.0.1:36333',
    region: process.env['S3_REGION'] ?? 'af-south-1',
    accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'm360-local',
    secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'] ?? 'm360-local',
  });
  const workerDb = new WorkerDatabaseService({
    environment: process.env['M360_ENVIRONMENT'] ?? 'local',
    logLevel: 'info',
    valkey: { host: '127.0.0.1', port: 6379, password: 'unused' },
    concurrency: 2,
    database: { platformUrl, poolMax: 4 },
    outbox: { pollIntervalMs: 0, batchSize: 50 },
    metricsPort: 0,
    smtp: { enabled: false, host: '127.0.0.1', port: 36026, from: 'noreply@m360.invalid' },
    s3: {
      endpoint: process.env['S3_ENDPOINT'] ?? process.env['S3_ENDPOINT_URL'] ?? 'http://127.0.0.1:36333',
      region: process.env['S3_REGION'] ?? 'af-south-1',
      bucket: process.env['S3_BUCKET'] ?? process.env['S3_BUCKET_EVIDENCE'] ?? 'm360-evidence',
      bronzeBucket: process.env['S3_BRONZE_BUCKET'] ?? process.env['S3_BUCKET_BRONZE'] ?? 'm360-bronze',
      accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'm360-local',
      secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'] ?? 'm360-local',
    },
    mfa: { baseUrl: apiClient.baseUrl, maxConcurrency: 2, userAgent: 'Municipal360-Research/1.0' },
  });

  const db = createPlatformClient({
    connectionString: platformUrl,
    poolMax: 4,
    applicationName: 'm360-s1-demo',
  });
  const dsRepo = new DataSourceRepository(db);
  const validationSvc = new MfaValidationService(workerDb);
  const syncSvc = new DataSourceSyncService(workerDb, apiClient, bronze, validationSvc);

  try {
    const seeded = await seedResearchReferenceCatalogues(db);
    console.log(`Seeded ${seeded.dataSources} public data sources.`);

    console.log('1/3 Syncing live Treasury cube catalogue, metadata versions & financial periods...');
    const meta = await syncSvc.syncTreasuryCatalogue({
      dataSourceCode: 'nt_municipal_finance_api',
      discoverPeriods: true,
      syncMunicipalities: true,
    });
    console.log('Metadata sync result:', JSON.stringify(meta));

    const rmDataset = await dsRepo.findDatasetByCode('nt_municipal_finance_api', 'repmaint_v2');
    if (!rmDataset) throw new Error('repmaint_v2 dataset not discovered');
    const periods = Array.isArray(rmDataset.availablePeriodsJson) ? rmDataset.availablePeriodsJson : [];
    console.log(
      `repmaint_v2 discovered ${periods.length} (FY × amount_type × period_length) period combinations; latest=${rmDataset.lastAvailablePeriod ?? '—'}.`,
    );

    console.log('2/3 Running bounded live bulk_csv import for repmaint_v2 (8 metros × FY2023..FY2024)...');
    const metroCodes = METROS.map((m) => m.demarcationCode);
    const job1 = await dsRepo.createIngestionJob({
      dataSourceId: rmDataset.dataSourceId,
      datasetId: rmDataset.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: metroCodes,
      financialYears: [2023, 2024],
      correlationId: `sprint1-demo-${Date.now()}`,
      requestedBy: 'sprint1-cli',
    });
    const run1 = await syncSvc.runIngestionJob(job1.id);
    console.log('Bulk CSV Run 1:', JSON.stringify(run1));

    console.log('3/3 Re-running identical import to verify idempotency (zero duplicate rows)...');
    const job2 = await dsRepo.createIngestionJob({
      dataSourceId: rmDataset.dataSourceId,
      datasetId: rmDataset.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: metroCodes,
      financialYears: [2023, 2024],
      correlationId: `sprint1-demo-idem-${Date.now()}`,
      requestedBy: 'sprint1-cli',
    });
    const run2 = await syncSvc.runIngestionJob(job2.id);
    console.log('Bulk CSV Run 2 (idempotent):', JSON.stringify(run2));

    const dqResults = await db.publicDqResult.findMany({
      where: { batchId: { in: run1.batchIds } },
      select: {
        checkCode: true,
        passed: true,
        severity: true,
        demarcationCode: true,
        financialYearEnd: true,
      },
    });
    const passedDq = dqResults.filter((d) => d.passed).length;
    console.log(`Validation checks on imported batches: ${passedDq}/${dqResults.length} passed.`);

    const src = await dsRepo.findDataSourceByCode('nt_municipal_finance_api');
    console.log(
      `DataSource health: enabled=${src?.enabled}, lastSuccessfulImportAt=${src?.lastSuccessfulImportAt?.toISOString()}, lastAvailablePeriod=${src?.lastAvailablePeriod}, consecutiveFailures=${src?.consecutiveFailures}.`,
    );
  } finally {
    await workerDb.onApplicationShutdown();
    await db.$disconnect();
    bronze.destroy();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
