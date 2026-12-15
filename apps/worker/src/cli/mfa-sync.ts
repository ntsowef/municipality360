/**
 * National Treasury Municipal Finance API live sync & reconciliation CLI (Phase 2, E7-1..E7-8).
 *
 * Usage:
 *   pnpm mfa:sync -- --metros --years "2022,2023,2024" --reconcile 2023
 *
 * Strictly read-only anonymous GET calls to `https://municipaldata.treasury.gov.za/api`
 * (`User-Agent: Municipal360-Research/1.0`, <= 2 concurrent requests, `officials` cube blocked).
 */
import { createHash } from 'node:crypto';

import {
  createPlatformClient,
  METROS,
  MfaCopyLoader,
  MfaPipelineRepository,
  MfaSchemaVersion,
  PublicBatchStatus,
  seedResearchReferenceCatalogues,
} from '@m360/database';
import { PublicBronzeStorage } from '@m360/storage';

import {
  isV1MfaCube,
  MunicipalFinanceApiClient,
  parseMfaLastUpdated,
  PUBLIC_MFA_P1_CUBES,
  PUBLIC_MFA_P2_CUBES,
} from '../adapters/public-mfa.client.js';
import { normaliseMfaFactsPage, normaliseMunicipalitiesCatalogue } from '../services/mfa-normaliser.js';
import { MfaValidationService } from '../services/mfa-validation.service.js';
import { ResearchIndicatorService } from '../services/research-indicator.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function strVal(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

async function main(): Promise<void> {
  const platformUrl = process.env['PLATFORM_DATABASE_URL'];
  if (!platformUrl) throw new Error('PLATFORM_DATABASE_URL is required in .env');

  const yearsRaw = parseArg('--years') ?? '2022,2023,2024';
  const years = yearsRaw
    .split(/[\s,]+/)
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 2020 && n <= 2100);
  const cubesRaw = parseArg('--cubes');
  const cubes = cubesRaw
    ? cubesRaw
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [...PUBLIC_MFA_P1_CUBES, 'audit_opinions'];
  const allMunicipalities = hasFlag('--all-municipalities');
  const metrosOnly = hasFlag('--metros') || !allMunicipalities;
  const reconcileYearRaw = parseArg('--reconcile');
  const reconcileYear = reconcileYearRaw ? Number.parseInt(reconcileYearRaw, 10) : years[years.length - 1];

  const apiClient = new MunicipalFinanceApiClient({
    baseUrl:
      process.env['MFA_API_BASE_URL'] ??
      process.env['MUNICIPAL_FINANCE_API_BASE'] ??
      'https://municipaldata.treasury.gov.za/api',
    maxConcurrency: 2,
    userAgent: process.env['MFA_USER_AGENT'] ?? 'Municipal360-Research/1.0',
  });
  const bronze = new PublicBronzeStorage({
    bucket: process.env['S3_BRONZE_BUCKET'] ?? process.env['S3_BUCKET_BRONZE'] ?? 'm360-bronze',
    endpoint: process.env['S3_ENDPOINT'] ?? process.env['S3_ENDPOINT_URL'] ?? 'http://127.0.0.1:36333',
    region: process.env['S3_REGION'] ?? 'af-south-1',
    accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'm360-local',
    secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'] ?? 'm360-local',
  });
  await bronze.ensureBucket();

  const db = createPlatformClient({
    connectionString: platformUrl,
    poolMax: 4,
    applicationName: 'm360-mfa-sync',
  });
  const repo = new MfaPipelineRepository(db);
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
      endpoint: process.env['S3_ENDPOINT'] ?? 'http://127.0.0.1:36333',
      region: process.env['S3_REGION'] ?? 'af-south-1',
      bucket: process.env['S3_BUCKET'] ?? 'm360-evidence',
      bronzeBucket: process.env['S3_BRONZE_BUCKET'] ?? 'm360-bronze',
      accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'm360-local',
      secretAccessKey: process.env['S3_SECRET_ACCESS_KEY'] ?? 'm360-local',
    },
    mfa: {
      baseUrl: apiClient.baseUrl,
      maxConcurrency: 2,
      userAgent: 'Municipal360-Research/1.0',
    },
  });
  const validationSvc = new MfaValidationService(workerDb);
  const indicatorSvc = new ResearchIndicatorService(workerDb, apiClient);
  const copyLoader = new MfaCopyLoader(platformUrl);

  try {
    await seedResearchReferenceCatalogues(db);

    // 1. Sync models, dimensions, demarcation changes, and all 257+ municipalities
    console.log('1/4 Syncing Municipal Finance API models, dimensions & municipality catalogue...');
    const modelCubes = [...new Set(['municipalities', ...PUBLIC_MFA_P2_CUBES, ...cubes])];
    const snapByCube = new Map<string, { id: string; stamp: string }>();

    for (const cubeName of modelCubes) {
      const { model, sourceUrl } = await apiClient.getCubeModel(cubeName);
      const lastUpdatedRaw = typeof model.last_updated === 'string' ? model.last_updated : null;
      const stamp = lastUpdatedRaw ?? new Date().toISOString().slice(0, 16);
      const modelReceipt = await bronze.putGzipJson(cubeName, stamp, 'model.json.gz', model);
      const res = await repo.upsertCubeAndDetectSnapshot({
        name: cubeName,
        label: typeof model.label === 'string' ? model.label : cubeName,
        schemaVersion: isV1MfaCube(cubeName) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
        updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
        lastUpdatedRaw,
        lastUpdatedAt: parseMfaLastUpdated(lastUpdatedRaw),
        modelJson: model,
        sourceUrl,
        modelBronzeUri: `s3://${modelReceipt.bucket}/${modelReceipt.key}`,
      });
      snapByCube.set(cubeName, { id: res.snapshot.id, stamp });

      if ('item' in model.dimensions) {
        const items = await apiClient.getDimensionMembers(cubeName, 'item');
        await repo.upsertItems(
          items
            .map((r) => ({
              cube: cubeName,
              code: strVal(r, 'item.code'),
              label: strVal(r, 'item.label') || strVal(r, 'item.code'),
              positionInReturnForm:
                typeof r['item.position_in_return_form'] === 'number'
                  ? r['item.position_in_return_form']
                  : null,
              returnFormStructure: strVal(r, 'item.return_form_structure') || 'unknown',
              composition: strVal(r, 'item.composition'),
            }))
            .filter((i) => i.code.length > 0),
        );
      }
      if ('function' in model.dimensions) {
        const fns = await apiClient.getDimensionMembers(cubeName, 'function');
        await repo.upsertFunctions(
          fns
            .map((r) => ({
              cube: cubeName,
              code: strVal(r, 'function.code'),
              label: strVal(r, 'function.label') || strVal(r, 'function.code'),
              categoryLabel: strVal(r, 'function.category_label') || null,
              subcategoryLabel: strVal(r, 'function.subcategory_label') || null,
            }))
            .filter((f) => f.code.length > 0),
        );
      }
    }

    const disestablished = new Set<string>();
    const demChanges: {
      oldDemarcationCode: string;
      newDemarcationCode: string;
      oldCodeTransition: string | null;
      newCodeTransition: string | null;
      effectiveDate: Date | null;
    }[] = [];
    for await (const page of apiClient.fetchFactsPages('demarcation_changes')) {
      for (const r of page.data) {
        const oldCode = strVal(r, 'old_demarcation.code').toUpperCase();
        const newCode = strVal(r, 'new_demarcation.code').toUpperCase();
        const oldTrans = strVal(r, 'old_code_transition.code') || null;
        if (!oldCode || !newCode) continue;
        if (oldTrans === 'disestablished') disestablished.add(oldCode);
        const dt = strVal(r, 'date.date');
        const parsedDate = dt ? new Date(dt.includes('T') ? dt : `${dt}T00:00:00Z`) : null;
        demChanges.push({
          oldDemarcationCode: oldCode,
          newDemarcationCode: newCode,
          oldCodeTransition: oldTrans,
          newCodeTransition: strVal(r, 'new_code_transition.code') || null,
          effectiveDate: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
        });
      }
    }
    const demCount = await repo.upsertDemarcationChanges(demChanges);

    let muniCount = 0;
    const retrievedAt = new Date();
    for await (const page of apiClient.fetchFactsPages('municipalities')) {
      const mapped = normaliseMunicipalitiesCatalogue(page.data, page.sourceUrl, retrievedAt, disestablished);
      muniCount += await repo.upsertMunicipalitiesBatch(mapped);
    }
    console.log(
      `Synced ${modelCubes.length} cube models, ${demCount} demarcation changes, ${muniCount} municipalities.`,
    );

    // 2. Extract Bronze & Load Silver via COPY
    const targetMunis: (string | null)[] = metrosOnly ? METROS.map((m) => m.demarcationCode) : [null];
    console.log(
      `2/4 Extracting & loading ${cubes.length} cube(s) × ${years.join(',')} for ${metrosOnly ? '8 metros' : 'all municipalities'}...`,
    );

    const correlationId = `mfa-sync-${Date.now()}`;
    let totalLoaded = 0;

    for (const cube of cubes) {
      const snap = snapByCube.get(cube);
      if (!snap) continue;
      for (const fy of years) {
        for (const muni of targetMunis) {
          const idemKey = createHash('sha256')
            .update(`${cube}:${snap.id}:${fy}:${muni ?? 'all'}:v1`)
            .digest('hex');
          const { batch, created } = await repo.findOrCreateBatch({
            snapshotId: snap.id,
            cube,
            financialYearEnd: fy,
            demarcationCode: muni,
            idempotencyKey: idemKey,
            correlationId,
          });
          if (!created && batch.status === PublicBatchStatus.loaded) {
            continue;
          }

          let rowsExtracted = 0;
          const rawPages: { uri: string; sha256: string; retrievedAt: Date }[] = [];
          for await (const page of apiClient.fetchFactsPages(cube, {
            financialYearEnd: fy,
            demarcationCode: muni,
          })) {
            const rel = `${fy}/${muni ? `${muni}-` : ''}page-${String(page.page).padStart(5, '0')}.json.gz`;
            const receipt = await bronze.putGzipJson(cube, snap.stamp, rel, {
              cube,
              page: page.page,
              sourceUrl: page.sourceUrl,
              retrievedAt: new Date().toISOString(),
              data: page.data,
            });
            const ro = await repo.recordRawObject({
              batchId: batch.id,
              pageNumber: page.page,
              uri: receipt.key,
              sourceUrl: page.sourceUrl,
              httpStatus: page.httpStatus,
              sha256: receipt.sha256,
              bytes: receipt.bytes,
              recordCount: page.data.length,
            });
            rawPages.push({ uri: ro.uri, sha256: ro.sha256, retrievedAt: ro.retrievedAt });
            rowsExtracted += page.data.length;
          }
          await repo.markBatchStatus(batch.id, PublicBatchStatus.landed, { rowsExtracted });

          if (cube === 'audit_opinions') {
            let opLoaded = 0;
            for (const p of rawPages) {
              const payload = await bronze.getGzipJson<{ data: Record<string, unknown>[] }>(p.uri, p.sha256);
              const ops = (payload?.data ?? [])
                .map((r) => ({
                  demarcationCode: strVal(r, 'demarcation.code').toUpperCase(),
                  financialYearEnd: Number(r['financial_year_end.year']),
                  opinionCode: strVal(r, 'opinion.code'),
                  opinionLabel: strVal(r, 'opinion.label') || strVal(r, 'opinion.code'),
                  reportUrl: strVal(r, 'opinion.report_url') || null,
                  lineageBatchId: batch.id,
                  sourceRetrievedAt: p.retrievedAt,
                }))
                .filter((o) => o.demarcationCode && Number.isInteger(o.financialYearEnd) && o.opinionCode);
              opLoaded += await repo.upsertAuditOpinions(ops);
            }
            await repo.markBatchStatus(batch.id, PublicBatchStatus.loaded, { rowsLoaded: opLoaded });
            totalLoaded += opLoaded;
          } else {
            let quarantined = 0;
            async function* stageGen() {
              for (const p of rawPages) {
                const payload = await bronze.getGzipJson<{ data: Record<string, unknown>[] }>(
                  p.uri,
                  p.sha256,
                );
                const norm = normaliseMfaFactsPage(cube, payload?.data ?? []);
                quarantined += norm.quarantinedCount;
                for (const row of norm.stageRows) yield row;
              }
            }
            const loadRes = await copyLoader.loadFactsStream(batch.id, stageGen(), 5_000);
            await repo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
              rowsLoaded: loadRes.rowsInserted,
              rowsSuperseded: loadRes.rowsSuperseded,
              rowsQuarantined: quarantined,
            });
            await validationSvc.validateLoadedBatch(batch.id);
            totalLoaded += loadRes.rowsInserted;
          }
        }
      }
      console.log(`  Finished cube ${cube}`);
    }
    console.log(`Loaded ${totalLoaded} new Silver rows.`);

    // 3. Compute Gold versioned indicators
    console.log('3/4 Computing Gold versioned M360 Research indicators...');
    const computed = await indicatorSvc.computeIndicators({
      ...(metrosOnly ? { demarcationCodes: METROS.map((m) => m.demarcationCode) } : {}),
      financialYears: years,
    });
    console.log(
      `Computed ${computed.valuesUpserted} Gold indicator value(s) across ${computed.municipalitiesProcessed} municipality(ies) and ${computed.yearsProcessed} year(s).`,
    );

    // 4. Reconcile metros against live National Treasury /aggregate
    if (reconcileYear && cubes.includes('incexp_v2')) {
      console.log(`4/4 Reconciling 8 metros for FY${reconcileYear} against National Treasury /aggregate...`);
      const report = await indicatorSvc.reconcileMetrosAgainstSource({
        financialYearEnd: reconcileYear,
        toleranceRand: 1,
        throwOnBreach: true,
      });
      for (const e of report.entries) {
        console.log(
          `  ${e.demarcationCode} FY${e.financialYearEnd}: M360=R${e.m360Amount} Source=R${e.sourceAmount} Diff=R${e.diffAmount} (${e.withinTolerance ? 'OK' : 'BREACH'})`,
        );
      }
      console.log(
        `Reconciliation PASSED (${report.entries.length} metro(s) reconciled within R${report.toleranceRand}).`,
      );
    }
  } finally {
    await copyLoader.close();
    await workerDb.onApplicationShutdown();
    await db.$disconnect();
    bronze.destroy();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
