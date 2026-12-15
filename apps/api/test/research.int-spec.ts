import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createPlatformClient,
  createTenantClient,
  DataSourceRepository,
  DEMO_TENANTS,
  DocumentCategory,
  DocumentRepository,
  ExportJobRepository,
  FinancialViewRepository,
  IctProcurementCategory,
  MfaCopyLoader,
  MfaPipelineRepository,
  MfaSchemaVersion,
  ProcurementProcessStatus,
  ProcurementRepository,
  PublicBatchStatus,
  TenantAdminRepository,
  withTenant,
  type MfaFactStageRow,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { PublicBronzeStorage, TenantObjectStorage, type TenantStorageOptions } from '@m360/storage';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { PUBLIC_BRONZE_STORAGE, TENANT_OBJECT_STORAGE } from '../src/infrastructure/storage.module';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

const ISSUER = 'http://127.0.0.1/realms/m360-research-test';
const AUDIENCE = 'm360-api';

interface GqlBody {
  data?: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string } }[];
}

interface JhbFixture {
  sourceUrl: string;
  sourceLastUpdated: string;
  cubes: Record<string, Record<string, unknown>[]>;
}

function strVal(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

function createInMemoryStorage(): TenantObjectStorage {
  const store = new Map<string, Buffer>();
  const fakeClient = {
    send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand' || name === 'CreateBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        store.set(String(cmd.input['Key']), Buffer.from(cmd.input['Body'] as Uint8Array));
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
  return new TenantObjectStorage({ bucket: 'm360-evidence', client: fakeClient });
}

function createInMemoryBronzeStorage(): PublicBronzeStorage {
  const store = new Map<string, Buffer>();
  const fakeClient = {
    send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand' || name === 'CreateBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        const body = cmd.input['Body'];
        store.set(String(cmd.input['Key']), Buffer.isBuffer(body) ? body : Buffer.from(body as Uint8Array));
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
  return new PublicBronzeStorage({ bucket: 'm360-bronze', client: fakeClient });
}

describe('Phase 2 M360 Research GraphQL & REST Export API (integration: PostGIS + Valkey)', () => {
  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let app: NestExpressApplication;
  let storage: TenantObjectStorage;
  let signingKey: { kid: string; privateKey: KeyObject };

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: signingKey.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'test-sub')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(signingKey.privateKey);
  }

  async function gql(
    query: string,
    opts: { token: string; tenant?: string; idempotencyKey?: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer()).post('/graphql').set('authorization', `Bearer ${opts.token}`);
    if (opts.tenant) req = req.set('x-m360-tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('idempotency-key', opts.idempotencyKey);
    const res = await req.send({ query, variables: opts.variables }).expect(200);
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jose = await import('jose');
    const jwk = await jose.exportJWK(publicKey);
    const kid = 'research-test-key';
    signingKey = { kid, privateKey };

    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);
    storage = createInMemoryStorage();

    // Load committed JHB FY2023 incexp_v2 + aged_debtor_v2 + aged_creditor_v2 + uifwexp fixture rows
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
    const platformDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
    const pipelineRepo = new MfaPipelineRepository(platformDb);
    const copyLoader = new MfaCopyLoader(db.appUrl);
    try {
      for (const cubeName of [
        'incexp_v2',
        'financial_position_v2',
        'capital_v2',
        'repmaint_v2',
        'aged_debtor_v2',
        'aged_creditor_v2',
        'uifwexp',
      ] as const) {
        const { snapshot } = await pipelineRepo.upsertCubeAndDetectSnapshot({
          name: cubeName,
          label: cubeName,
          schemaVersion: MfaSchemaVersion.v2,
          updateCycle: 'quarter',
          lastUpdatedRaw: fixture.sourceLastUpdated,
          lastUpdatedAt: new Date('2026-12-08T07:52:00Z'),
          modelJson: { dimensions: {}, measures: {} },
          sourceUrl: `${fixture.sourceUrl}/cubes/${cubeName}/model`,
        });
        const { batch } = await pipelineRepo.findOrCreateBatch({
          snapshotId: snapshot.id,
          cube: cubeName,
          financialYearEnd: 2023,
          demarcationCode: 'JHB',
          idempotencyKey: `api-test-${cubeName}-2023`,
          correlationId: 'corr-api-research-seed',
        });
        const rows: MfaFactStageRow[] = [];
        const measures =
          cubeName === 'aged_debtor_v2' || cubeName === 'aged_creditor_v2'
            ? [
                'total_amount',
                'l30_amount',
                'l60_amount',
                'l90_amount',
                'l120_amount',
                'l1_amount',
                'g1_amount',
              ]
            : ['amount'];
        for (const r of fixture.cubes[cubeName] ?? []) {
          for (const m of measures) {
            const v = r[m];
            rows.push({
              cube: cubeName,
              demarcationCode: strVal(r['demarcation.code']),
              financialYearEnd: Number(r['financial_year_end.year']),
              periodLength: r['period_length.length'] === 'month' ? 'month' : 'year',
              financialPeriod: Number(r['financial_period.period'] ?? r['financial_year_end.year']),
              amountType: strVal(r['amount_type.code'], 'AUDA'),
              itemCode: strVal(r['item.code']),
              functionCode: strVal(r['function.code']),
              extraDimCode:
                cubeName === 'aged_debtor_v2'
                  ? strVal(r['customer_group.code'])
                  : cubeName === 'capital_v2'
                    ? strVal(r['capital_type.code'])
                    : '',
              measure: m,
              value: typeof v === 'number' ? v.toFixed(2) : null,
              returnFormStructure:
                r['item.return_form_structure'] === 'line_item' ||
                r['item.return_form_structure'] === 'subtotal'
                  ? r['item.return_form_structure']
                  : 'unknown',
              isComparativeRestatement: false,
            });
          }
        }
        const loaded = await copyLoader.loadFactsStream(batch.id, rows);
        await pipelineRepo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
          rowsLoaded: loaded.rowsInserted,
        });
      }

      // Insert one Gold indicator value for JHB FY2023
      const def = await platformDb.indicatorDefinition.findUniqueOrThrow({
        where: { code: 'research.uifw_expenditure_total' },
        include: { versions: { take: 1 } },
      });
      await platformDb.researchIndicatorValue.create({
        data: {
          demarcationCode: 'JHB',
          financialYearEnd: 2023,
          indicatorVersionId: def.versions[0]!.id,
          value: '2109906000.0000',
          numerator: '2109906000.00',
          valueBasis: 'AUDA',
          primaryCube: 'uifwexp',
          sourceRetrievedAt: new Date('2026-12-13T00:00:00Z'),
          isProvisional: false,
          inputsRef: { cube: 'uifwexp' },
        },
      });

      // Refresh Gold materialized views so Sprint 3 analytics queries read fixture data
      await new FinancialViewRepository(platformDb).refreshGoldViews(true);
    } finally {
      await copyLoader.close();
      await platformDb.$disconnect();
    }

    jwksServer = createServer((req, res) => {
      if (req.url === '/protocol/openid-connect/certs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [{ ...jwk, kid, use: 'sig', alg: 'RS256' }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => jwksServer.listen(0, '127.0.0.1', r));
    const { port } = jwksServer.address() as AddressInfo;

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      RATE_LIMIT_PER_MINUTE: '1000',
      OIDC_ISSUER_URL: ISSUER,
      OIDC_JWKS_URI: `http://127.0.0.1:${port}/protocol/openid-connect/certs`,
      OIDC_AUDIENCE: AUDIENCE,
    });

    const bronzeStorage = createInMemoryBronzeStorage();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(storage)
      .overrideProvider(PUBLIC_BRONZE_STORAGE)
      .useValue(bronzeStorage)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((r) => {
      jwksServer.close(() => {
        r();
      });
    });
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('serves attributed Research profiles, indicators, budget-vs-actual, aged accounts, and enforces Q6 v1/v2 separation & @RequireModule(research)', async () => {
    const viewerToken = await signToken({
      sub: 'res-viewer-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });

    // 1. Municipality profile + attribution + disclaimer
    const profileRes = await gql(
      `{
        researchMunicipalityProfile(demarcationCode: "JHB", financialYearEnd: 2023) {
          municipality { demarcationCode name peerGroupCode peerGroupLabel source { isRealTime } }
          availableYears
          selectedYear
          indicators { indicatorCode value valueBasis origin isVerifiedRegulatory source { isRealTime } attributionNotice }
          periodicDataNotice
          disclaimer
        }
      }`,
      { token: viewerToken, tenant: 'demo-a' },
    );
    expect(profileRes.errors).toBeUndefined();
    const prof = profileRes.data!.researchMunicipalityProfile;
    expect(prof.municipality.peerGroupCode).toBe('A');
    expect(prof.municipality.source.isRealTime).toBe(false);
    expect(prof.indicators).toHaveLength(1);
    expect(prof.indicators[0].indicatorCode).toBe('research.uifw_expenditure_total');
    expect(prof.indicators[0].origin).toBe('m360');
    expect(prof.indicators[0].isVerifiedRegulatory).toBe(false);
    expect(prof.indicators[0].attributionNotice).toContain('National Treasury');
    expect(prof.disclaimer).toContain('not endorsed');

    // 2. Q6 / RES-R5 guard rejects pre-FY2020 v1 years in comparisons
    const v1Reject = await gql(
      `{ researchIndicators(first: 10, filter: { demarcationCodes: ["JHB"], financialYears: [2018, 2023] }) { edges { node { id } } } }`,
      { token: viewerToken, tenant: 'demo-a' },
    );
    expect(v1Reject.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 3. Budget vs Actual (line_item only) & Aged Debtors (48.39 bn, no double counting)
    const bva = await gql(
      `{
        researchBudgetVsActual(demarcationCode: "JHB", financialYearEnd: 2023) {
          rows { functionCode revenueActual expenditureActual }
          source { isRealTime }
        }
        researchAgedDebtors(demarcationCode: "JHB", financialYearEnd: 2023) {
          selectedPeriod
          totalAmount
          source { isRealTime }
        }
      }`,
      { token: viewerToken, tenant: 'demo-a' },
    );
    expect(bva.errors).toBeUndefined();
    expect(bva.data!.researchBudgetVsActual.rows.length).toBeGreaterThan(0);
    expect(bva.data!.researchAgedDebtors.totalAmount).toBe('48388506940');

    // 4. Disabling `research.finance_benchmarks` feature for demo-b blocks demo-b while demo-a continues working
    const platAdmin = await signToken({
      sub: 'plat-admin-1',
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const viewerB = await signToken({
      sub: 'res-viewer-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });

    const pDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 1 });
    try {
      const adminRepo = new TenantAdminRepository(pDb);
      await adminRepo.setFeatureEntitlement({
        tenantId: DEMO_TENANTS[1].id,
        featureCode: 'research.finance_benchmarks',
        enabled: false,
        validFrom: new Date('2026-07-01T00:00:00Z'),
        updatedBy: 'plat-admin-1',
      });
    } finally {
      await pDb.$disconnect();
    }

    const blockedB = await gql(
      '{ researchMunicipalities(first: 5) { edges { node { demarcationCode } } } }',
      { token: viewerB, tenant: 'demo-b' },
    );
    expect(blockedB.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // platform_admin can trigger public MFA sync; research_viewer cannot
    const syncOk = await gql(
      'mutation { triggerPublicMfaSync(input: { cube: "repmaint_v2", financialYearEnd: 2023, demarcationCode: "JHB" }) { jobId queue } }',
      { token: platAdmin },
    );
    expect(syncOk.errors).toBeUndefined();
    expect(syncOk.data!.triggerPublicMfaSync.queue).toBe('ingest');
  });

  it('creates tenant-isolated async exports via REST POST /api/v1/exports with Idempotency-Key and secures downloads', async () => {
    const viewerA = await signToken({
      sub: 'res-exp-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });
    const viewerB = await signToken({
      sub: 'res-exp-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });

    const post1 = await request(app.getHttpServer())
      .post('/api/v1/exports')
      .set('authorization', `Bearer ${viewerA}`)
      .set('x-m360-tenant', 'demo-a')
      .set('idempotency-key', 'exp-idem-001')
      .send({ format: 'csv', dataset: 'research_indicators', filter: { financialYears: [2023] } })
      .expect(202);
    const exportId = (post1.body as { id: string }).id;
    expect(exportId).toBeTruthy();

    // Idempotent replay returns identical export job ID
    const post2 = await request(app.getHttpServer())
      .post('/api/v1/exports')
      .set('authorization', `Bearer ${viewerA}`)
      .set('x-m360-tenant', 'demo-a')
      .set('idempotency-key', 'exp-idem-001')
      .send({ format: 'csv', dataset: 'research_indicators', filter: { financialYears: [2023] } })
      .expect(202);
    expect((post2.body as { id: string }).id).toBe(exportId);

    // Tenant B cannot view Tenant A's export job (404, no existence oracle)
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${exportId}`)
      .set('authorization', `Bearer ${viewerB}`)
      .set('x-m360-tenant', 'demo-b')
      .expect(404);

    // Simulate worker completing export artifact in Tenant A's S3 prefix and verify authenticated download
    const csvPayload = 'Municipality,Value\r\nJHB,2109906000.00\r\n';
    const receipt = await storage.putBytes(
      DEMO_TENANTS[0].id,
      'exports',
      `${exportId}.csv`,
      csvPayload,
      'text/csv; charset=utf-8',
    );
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const docRepo = new DocumentRepository();
      const expRepo = new ExportJobRepository();
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const doc = await docRepo.create(tx, {
          category: DocumentCategory.export,
          filename: 'research-jhb.csv',
          contentType: 'text/csv; charset=utf-8',
          byteSize: receipt.bytes,
          sha256: receipt.sha256,
          storageKey: receipt.key,
          uploadedBy: 'res-exp-a',
          isSynthetic: true,
        });
        await expRepo.markCompleted(tx, exportId, { documentId: doc.id, rowCount: 1 });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    const dlA = await request(app.getHttpServer())
      .get(`/api/v1/exports/${exportId}/download`)
      .set('authorization', `Bearer ${viewerA}`)
      .set('x-m360-tenant', 'demo-a')
      .expect(200);
    expect(dlA.headers['x-content-type-options']).toBe('nosniff');
    expect(dlA.text).toBe(csvPayload);

    // Tenant B cannot download Tenant A's export artifact
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${exportId}/download`)
      .set('authorization', `Bearer ${viewerB}`)
      .set('x-m360-tenant', 'demo-b')
      .expect(404);
  });

  it('exposes Sprint 1 Data Source Registry, SSRF rejection, Datasets, and Import Job lifecycle via GraphQL', async () => {
    const platAdmin = await signToken({
      sub: 'plat-admin-s1',
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const viewerA = await signToken({
      sub: 'res-viewer-s1',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });

    // 1. Seeded data sources readable by both platform_admin and licensed tenant research_viewer
    const listRes = await gql(
      '{ researchDataSources(first: 20) { edges { node { id code enabled allowedHosts } } } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(listRes.errors).toBeUndefined();
    const sources = listRes.data!.researchDataSources.edges.map((e: any) => e.node);
    expect(sources.length).toBeGreaterThanOrEqual(9);
    expect(sources.some((s: any) => s.code === 'nt_municipal_finance_api' && s.enabled)).toBe(true);

    // 2. SSRF rejection when registering a private IP or HTTP data source
    const ssrfBlocked = await gql(
      `mutation {
        registerDataSource(input: {
          code: "ssrf_test_bad",
          name: "SSRF Test",
          publishingOrganisation: "Test",
          category: public_finance,
          baseUrl: "https://169.254.169.254/latest",
          allowedHosts: ["169.254.169.254"],
          dataFormat: "JSON",
          integrationType: rest_api,
          publicationFrequency: "Daily",
          ownershipClass: public_open,
          usageTerms: "Public attribution terms for testing."
        }) { id }
      }`,
      { token: platAdmin },
    );
    expect(ssrfBlocked.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 3. Valid data source registration & toggle works for platform_admin; forbidden for research_viewer
    const regOk = await gql(
      `mutation {
        registerDataSource(input: {
          code: "s1_verified_src",
          name: "Sprint 1 Verified Source",
          publishingOrganisation: "National Treasury",
          category: public_finance,
          baseUrl: "https://municipaldata.treasury.gov.za/api",
          allowedHosts: ["municipaldata.treasury.gov.za"],
          dataFormat: "JSON / CSV",
          integrationType: rest_api,
          publicationFrequency: "Quarterly",
          ownershipClass: public_attributed,
          usageTerms: "Public attribution terms required."
        }) { id code enabled }
      }`,
      { token: platAdmin },
    );
    expect(regOk.errors).toBeUndefined();
    const createdId = regOk.data!.registerDataSource.id as string;

    const regDenied = await gql(
      `mutation { updateDataSource(input: { id: "${createdId}", enabled: true }) { id } }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(regDenied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 4. Sync metadata queues job, and start/cancel/retry import job lifecycle works
    const syncJob = await gql(
      'mutation { syncDataSourceMetadata(input: { dataSourceCode: "nt_municipal_finance_api" }) { jobId queue jobName } }',
      { token: platAdmin },
    );
    expect(syncJob.errors).toBeUndefined();
    expect(syncJob.data!.syncDataSourceMetadata.queue).toBe('ingest');

    const pDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 1 });
    try {
      const dsRepo = new DataSourceRepository(pDb);
      const ntSrc = await dsRepo.findDataSourceByCode('nt_municipal_finance_api');
      await dsRepo.upsertDataset({
        dataSourceId: ntSrc!.id,
        code: 'repmaint_v2',
        name: 'Repairs and Maintenance (v2)',
        category: 'public_finance_v2',
        schemaVersion: MfaSchemaVersion.v2,
        format: 'json/csv',
        updateCycle: 'quarter',
      });
    } finally {
      await pDb.$disconnect();
    }

    const started = await gql(
      `mutation {
        startResearchImport(input: {
          dataSourceCode: "nt_municipal_finance_api",
          datasetCode: "repmaint_v2",
          importMode: bulk_csv,
          demarcationCodes: ["JHB", "CPT"],
          financialYears: [2023]
        }) { id status importMode demarcationCodes financialYears }
      }`,
      { token: platAdmin },
    );
    expect(started.errors).toBeUndefined();
    const importJobId = started.data!.startResearchImport.id as string;
    expect(started.data!.startResearchImport.importMode).toBe('bulk_csv');

    const cancelled = await gql(
      `mutation { cancelResearchImportJob(jobId: "${importJobId}") { id status cancelRequested } }`,
      { token: platAdmin },
    );
    expect(cancelled.errors).toBeUndefined();
    expect(cancelled.data!.cancelResearchImportJob.status).toBe('cancelled');

    const retried = await gql(
      `mutation { retryResearchImportJob(jobId: "${importJobId}") { id status cancelRequested } }`,
      { token: platAdmin },
    );
    expect(retried.errors).toBeUndefined();
    expect(retried.data!.retryResearchImportJob.status).toBe('queued');
  });

  it('serves Sprint 2 financial periods, Silver view annual financial summaries (NULL-preserving), metrics, incremental sync, schedule & quarantine triage', async () => {
    const platAdmin = await signToken({
      sub: 'plat-admin-s2',
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const viewerA = await signToken({
      sub: 'res-viewer-s2',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['otp'],
    });

    // 1. Conformed financial periods + annual financial summary from reference_views.*
    const periodsRes = await gql(
      '{ researchFinancialPeriods(financialYearEnd: 2023, periodLength: year, first: 10) { periodLabel isAnnual } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(periodsRes.errors).toBeUndefined();
    expect(periodsRes.data!.researchFinancialPeriods[0].periodLabel).toBe('FY2022/23 Annual');

    const summaryRes = await gql(
      `{
        researchFinancialSummary(demarcationCode: "JHB", financialYearEnd: 2023) {
          periodLabel
          actualBasis
          capitalAcquisitionActual
          repairsMaintenanceActual
          agedDebtorsTotal
          uifwTotal
          source { isRealTime }
        }
        missing: researchFinancialSummary(demarcationCode: "ZZZ", financialYearEnd: 2023) {
          actualBasis
          operatingRevenueActual
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(summaryRes.errors).toBeUndefined();
    expect(summaryRes.data!.researchFinancialSummary.actualBasis).toBe('AUDA');
    expect(summaryRes.data!.researchFinancialSummary.capitalAcquisitionActual).toBe('6645901983');
    expect(summaryRes.data!.researchFinancialSummary.uifwTotal).toBe('2109906000');
    expect(summaryRes.data!.researchFinancialSummary.source.isRealTime).toBe(false);
    expect(summaryRes.data!.missing.actualBasis).toBeNull();
    expect(summaryRes.data!.missing.operatingRevenueActual).toBeNull();

    // 2. Ingestion metrics + incremental delta sync + schedule update + quarantine triage
    const metricsRes = await gql(
      '{ researchIngestionMetrics { totalSources enabledSources totalSilverRows openRejectedRecords } }',
      { token: platAdmin },
    );
    expect(metricsRes.errors).toBeUndefined();
    expect(metricsRes.data!.researchIngestionMetrics.totalSources).toBeGreaterThanOrEqual(9);

    const deltaRes = await gql(
      'mutation { triggerIncrementalSync(input: { dataSourceCode: "nt_municipal_finance_api", demarcationCodes: ["JHB"], financialYears: [2023] }) { jobId queue jobName } }',
      { token: platAdmin },
    );
    expect(deltaRes.errors).toBeUndefined();
    expect(deltaRes.data!.triggerIncrementalSync.jobName).toBe('research.data_source.incremental_sync');

    const pDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 1 });
    let ntSourceId: string;
    let rejectedId: string;
    try {
      const dsRepo = new DataSourceRepository(pDb);
      const nt = await dsRepo.findDataSourceByCode('nt_municipal_finance_api');
      ntSourceId = nt!.id;
      const anyBatch = await pDb.publicIngestBatch.findFirst();
      await dsRepo.recordRejectedRecords([
        {
          batchId: anyBatch!.id,
          cube: 'repmaint_v2',
          rowRef: 'api-s2:1',
          reasonCode: 'INVALID_DECIMAL_VALUE',
          reasonDetail: 'Bad numeric value',
          rawPayloadJson: { amount: 'BAD' },
        },
      ]);
      const list = await dsRepo.listRejectedRecords({ batchId: anyBatch!.id });
      rejectedId = list.items[0]!.id;
    } finally {
      await pDb.$disconnect();
    }

    const schedOk = await gql(
      `mutation { updateDataSourceSchedule(input: { id: "${ntSourceId}", syncScheduleCron: "0 2 * * *", autoIncrementalSync: true }) { id syncScheduleCron autoIncrementalSync } }`,
      { token: platAdmin },
    );
    expect(schedOk.errors).toBeUndefined();
    expect(schedOk.data!.updateDataSourceSchedule.syncScheduleCron).toBe('0 2 * * *');

    const schedBad = await gql(
      `mutation { updateDataSourceSchedule(input: { id: "${ntSourceId}", syncScheduleCron: "bad", autoIncrementalSync: true }) { id } }`,
      { token: platAdmin },
    );
    expect(schedBad.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    const triageOk = await gql(
      `mutation { triageRejectedRecord(input: { id: "${rejectedId}", status: dismissed, triageNotes: "Reviewed and dismissed." }) { id status triagedBy } }`,
      { token: platAdmin },
    );
    expect(triageOk.errors).toBeUndefined();
    expect(triageOk.data!.triageRejectedRecord.status).toBe('dismissed');
    expect(triageOk.data!.triageRejectedRecord.triagedBy).toBe('plat-admin-s2');
  });

  it('serves Sprint 3 Gold Financial & Infrastructure Intelligence GraphQL queries, enforces Q6 < 2020 boundary, and enqueues refreshResearchViews', async () => {
    const viewerA = await signToken({
      sub: 'viewer-a-s3',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });
    const platAdmin = await signToken({
      sub: 'plat-admin-s3',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. National Research Overview (Gold materialized view)
    const overviewRes = await gql(
      `{
        researchNationalOverview(financialYearEnd: 2023) {
          financialYearEnd
          periodLabel
          activeMetrosCount
          metrosWithFinancialData
          periodicDataNotice
          disclaimer
          source { isRealTime }
          metros {
            demarcationCode
            actualBasis
            operatingRevenue
            operatingExpenditure
            capitalAcquisitionTotal
            uifwTotal
          }
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(overviewRes.errors).toBeUndefined();
    expect(overviewRes.data!.researchNationalOverview.activeMetrosCount).toBe(8);
    expect(overviewRes.data!.researchNationalOverview.source.isRealTime).toBe(false);
    expect(overviewRes.data!.researchNationalOverview.disclaimer).toMatch(/not endorsed/i);
    const jhbRow = (
      overviewRes.data!.researchNationalOverview.metros as {
        demarcationCode: string;
        capitalAcquisitionTotal: string | null;
      }[]
    ).find((m) => m.demarcationCode === 'JHB');
    expect(jhbRow?.capitalAcquisitionTotal).toBe('6645901983');

    // 2. Revenue & Expenditure Analysis (revenue + expenditure with non-cash opex)
    const revExpRes = await gql(
      `{
        rev: researchRevenueExpenditureAnalysis(demarcationCode: "JHB", financialYearEnd: 2023, flowClass: revenue) {
          actualBasis
          totalActual
          nonCashOpexTotal
          rows { itemCode itemLabel actualAmount shareOfActualPct }
        }
        exp: researchRevenueExpenditureAnalysis(demarcationCode: "JHB", financialYearEnd: 2023, flowClass: expenditure) {
          actualBasis
          totalActual
          nonCashOpexTotal
          rows { itemCode isNonCashOpex actualAmount }
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(revExpRes.errors).toBeUndefined();
    expect(revExpRes.data!.rev.actualBasis).toBe('AUDA');
    expect(revExpRes.data!.rev.nonCashOpexTotal).toBeNull();
    expect((revExpRes.data!.rev.rows as unknown[]).length).toBeGreaterThan(0);
    expect(revExpRes.data!.exp.actualBasis).toBe('AUDA');
    expect((revExpRes.data!.exp.rows as unknown[]).length).toBeGreaterThan(0);

    // 3. Infrastructure Intelligence (NEW/RENEWAL/UPGRADING + R&M % PPE)
    const infraRes = await gql(
      `{
        researchInfrastructureIntelligence(demarcationCode: "JHB", financialYearEnd: 2023) {
          actualBasis
          capitalTotalActual
          renewalAndUpgradingSharePct
          repairsMaintenanceTotal
          repairsMaintenancePctPpe
          methodologyNotice
          capitalMix { capitalTypeCode actualAmount shareOfActualPct }
          topCapitalFunctions { functionCode totalAmount }
          repairsMaintenanceItems { itemCode actualAmount }
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(infraRes.errors).toBeUndefined();
    expect(infraRes.data!.researchInfrastructureIntelligence.capitalTotalActual).toBe('6645901983');
    expect(infraRes.data!.researchInfrastructureIntelligence.renewalAndUpgradingSharePct).toBe('46.91');
    expect(infraRes.data!.researchInfrastructureIntelligence.repairsMaintenancePctPpe).toBe('1.74');
    expect(infraRes.data!.researchInfrastructureIntelligence.methodologyNotice).toMatch(/AGENTS\.md C9/);

    // 4. Q6 mSCOA v1/v2 boundary rejected for pre-2020 years
    const q6Bad = await gql('{ researchNationalOverview(financialYearEnd: 2019) { financialYearEnd } }', {
      token: viewerA,
      tenant: 'demo-a',
    });
    expect(q6Bad.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 5. refreshResearchViews is platform_admin only and enqueues on analytics queue
    const refreshDenied = await gql('mutation { refreshResearchViews { jobId } }', {
      token: viewerA,
      tenant: 'demo-a',
    });
    expect(refreshDenied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const refreshOk = await gql(
      'mutation { refreshResearchViews(concurrently: true) { jobId queue jobName } }',
      {
        token: platAdmin,
      },
    );
    expect(refreshOk.errors).toBeUndefined();
    expect(refreshOk.data!.refreshResearchViews.queue).toBe('analytics');
    expect(refreshOk.data!.refreshResearchViews.jobName).toBe('research.refresh_views');
  });

  it('serves Sprint 4 Municipal Benchmarking (raw/per_capita/per_household), MapLibre points, OCDS Procurement & Supplier Intelligence GraphQL APIs', async () => {
    const viewerA = await signToken({
      sub: 'viewer-a-s4',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });
    const platAdmin = await signToken({
      sub: 'plat-admin-s4',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Seed one synthetic OCDS release in reference.* for API query assertions
    const pDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 1 });
    let supplierId: string;
    try {
      const procRepo = new ProcurementRepository(pDb);
      await procRepo.upsertOcdsRelease({
        ocid: 'ocds-9t57fa-api-s4-001',
        demarcationCode: 'JHB',
        buyerName: 'City of Johannesburg Metropolitan Municipality',
        title: 'Municipal ERP and Billing Compliance Support',
        status: ProcurementProcessStatus.complete,
        procurementMethod: 'open',
        mainCategory: 'services',
        isIctRelated: true,
        ictCategory: IctProcurementCategory.erp,
        publishedDate: new Date('2026-11-15T10:00:00Z'),
        tenderEndDate: new Date('2026-10-15T10:30:00Z'),
        sourceUrl: 'https://ocds-api.etenders.gov.za/api/OCDSReleases',
        rawReleaseSha256: 'b'.repeat(64),
        coverageLimitationNote: 'Undisclosed contract values and expiry dates are never inferred.',
        isSynthetic: true,
        tenders: [
          {
            externalTenderId: 'JHB-S4-001',
            title: 'Municipal ERP Support',
            status: 'complete',
            valueAmount: '48500000.00',
            valueCurrency: 'ZAR',
          },
        ],
        awards: [
          {
            externalAwardId: 'AWD-S4-001',
            supplier: {
              identifierScheme: 'ZA-CSD',
              identifierId: 'MAAA0077777',
              legalName: 'Mzansi Municipal Systems (Pty) Ltd',
            },
            status: 'active',
            valueAmount: '46250000.50',
            valueCurrency: 'ZAR',
          },
        ],
        contracts: [
          {
            externalContractId: 'CON-S4-001',
            externalAwardId: 'AWD-S4-001',
            supplier: {
              identifierScheme: 'ZA-CSD',
              identifierId: 'MAAA0077777',
              legalName: 'Mzansi Municipal Systems (Pty) Ltd',
            },
            status: 'active',
            periodEndDate: null, // Undisclosed expiry date must remain NULL!
            valueAmount: '46250000.50',
            valueCurrency: 'ZAR',
          },
        ],
      });
      const supList = await procRepo.listSuppliers({ includeSynthetic: true });
      supplierId = supList.items.find((s) => s.identifierId === 'MAAA0077777')!.id;
    } finally {
      await pDb.$disconnect();
    }

    // 1. Benchmarking (per_capita + per_household NULL check + Q6 < 2020 guard)
    const benchRes = await gql(
      `{
        perCap: researchBenchmarks(metricCode: "finance.operating_revenue", financialYearEnd: 2023, peerGroupCode: "A", metricBasis: per_capita) {
          distribution { unit sampleSize medianValue methodologyNote }
          entries { demarcationCode value denominatorValue boundaryChangeFlag }
        }
        perHh: researchBenchmarks(metricCode: "finance.operating_revenue", financialYearEnd: 2023, peerGroupCode: "A", metricBasis: per_household) {
          distribution { unit sampleSize medianValue }
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(benchRes.errors).toBeUndefined();
    expect(benchRes.data!.perCap.distribution.unit).toBe('ZAR/capita');
    expect(benchRes.data!.perCap.distribution.sampleSize).toBe(1);
    expect(benchRes.data!.perCap.distribution.methodologyNote).toMatch(/No unsupported composite/i);
    expect(benchRes.data!.perHh.distribution.sampleSize).toBe(0);
    expect(benchRes.data!.perHh.distribution.medianValue).toBeNull();

    const benchBadQ6 = await gql(
      '{ researchBenchmarks(metricCode: "finance.operating_revenue", financialYearEnd: 2019) { distribution { sampleSize } } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(benchBadQ6.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. MapLibre WGS 84 spatial points
    const mapRes = await gql(
      '{ researchMunicipalityMapPoints(financialYearEnd: 2023) { demarcationCode centroidLat centroidLng metricUnit metricValue } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(mapRes.errors).toBeUndefined();
    expect((mapRes.data!.researchMunicipalityMapPoints as unknown[]).length).toBe(8);

    // 3. Procurement & Supplier Intelligence (synthetic hidden by default, shown with includeSynthetic: true)
    const procProd = await gql('{ researchProcurementProcesses(first: 10) { edges { node { ocid } } } }', {
      token: viewerA,
      tenant: 'demo-a',
    });
    expect(procProd.errors).toBeUndefined();
    expect((procProd.data!.researchProcurementProcesses.edges as unknown[]).length).toBe(0);

    const procSynth = await gql(
      `{
        researchProcurementProcesses(first: 10, isIctRelated: true, ictCategory: erp, includeSynthetic: true) {
          edges { node { ocid demarcationCode isIctRelated ictCategory isSynthetic contracts { periodEndDate } } }
        }
        one: researchProcurementProcess(ocid: "ocds-9t57fa-api-s4-001") {
          ocid buyerName awards { supplierName valueAmount }
        }
        suppliers: researchSuppliers(first: 10, isIctOnly: true, includeSynthetic: true) {
          edges { node { id legalName awardCount disclosedAwardTotal municipalitiesServed } }
        }
        profile: researchSupplierProfile(id: "${supplierId}") {
          supplier { legalName }
          awards { ocid valueAmount }
          coverageLimitationNote
        }
      }`,
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(procSynth.errors).toBeUndefined();
    expect(procSynth.data!.one.ocid).toBe('ocds-9t57fa-api-s4-001');
    expect(procSynth.data!.profile.supplier.legalName).toBe('Mzansi Municipal Systems (Pty) Ltd');
    expect(procSynth.data!.profile.coverageLimitationNote).toMatch(/never inferred|omitted/i);

    // 4. Platform-only sync & benchmark triggers
    const ocdsOk = await gql(
      'mutation { triggerOcdsProcurementSync(input: { dateFrom: "2026-11-01", dateTo: "2026-12-13" }) { jobId queue jobName } }',
      { token: platAdmin },
    );
    expect(ocdsOk.errors).toBeUndefined();
    expect(ocdsOk.data!.triggerOcdsProcurementSync.jobName).toBe('research.procurement.sync_ocds');

    const benchJobOk = await gql(
      'mutation { triggerBenchmarkComputation(input: { financialYears: [2023], peerGroupCodes: ["A"] }) { jobId queue jobName } }',
      { token: platAdmin },
    );
    expect(benchJobOk.errors).toBeUndefined();
    expect(benchJobOk.data!.triggerBenchmarkComputation.jobName).toBe('research.compute_benchmarks');
  });

  it('manages Sprint 5 ResearchDocuments, page-cited Findings/Evidence, Confirmed vs Hypothesis Tech Landscape, and strictly isolates Internal BusinessOpportunities', async () => {
    const platAdmin = await signToken({
      sub: 'plat-admin-s5',
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });
    const internalBd = await signToken({
      sub: 'splitz-bd-s5',
      realm_access: { roles: ['internal_bd'] },
      amr: ['pwd', 'otp'],
    });
    const tenantAdminA = await signToken({
      sub: 'tenant-admin-a-s5',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const viewerA = await signToken({
      sub: 'viewer-a-s5',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Register ResearchDocument with base64 text payload -> stores in Bronze S3 & queues extraction
    const b64 = Buffer.from(
      'Page 1: Municipal IDP Priorities\fPage 2: ICT Modernisation Programme',
      'utf8',
    ).toString('base64');
    const regDoc = await gql(
      `mutation ($b64: String!) {
        registerResearchDocument(input: {
          title: "City of Johannesburg IDP 2024/25"
          demarcationCode: "JHB"
          publisher: "City of Johannesburg"
          financialYearEnd: 2025
          documentCategory: idp
          sourceUrl: "https://www.joburg.org.za/idp-2025.txt"
          filename: "idp-2025.txt"
          mimeType: "text/plain"
          contentBase64: $b64
          isSynthetic: true
        }) {
          id title storageKey sha256 extractionStatus verificationStatus extractionWarning
        }
      }`,
      { token: platAdmin, variables: { b64 } },
    );
    expect(regDoc.errors).toBeUndefined();
    const docId = regDoc.data!.registerResearchDocument.id as string;
    expect(regDoc.data!.registerResearchDocument.storageKey).toMatch(
      /^bronze\/public\/research-documents\/JHB-2025\//,
    );
    expect(regDoc.data!.registerResearchDocument.extractionStatus).toBe('pending');
    expect(regDoc.data!.registerResearchDocument.extractionWarning).toMatch(/untrusted data/i);

    const verDoc = await gql(
      `mutation { verifyResearchDocument(input: { documentId: "${docId}", status: verified }) { id verificationStatus verifiedBy } }`,
      { token: platAdmin },
    );
    expect(verDoc.errors).toBeUndefined();
    expect(verDoc.data!.verifyResearchDocument.verificationStatus).toBe('verified');

    // Tenant viewer with licensed M360 Research can read documents (synthetic gated by includeSynthetic)
    const docsForViewer = await gql(
      '{ researchDocuments(first: 10, demarcationCode: "JHB", includeSynthetic: true) { edges { node { id title verificationStatus } } } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(docsForViewer.errors).toBeUndefined();
    expect(
      (docsForViewer.data!.researchDocuments.edges as { node: { id: string } }[]).some(
        (e) => e.node.id === docId,
      ),
    ).toBe(true);

    // 2. ResearchFinding + page-referenced EvidenceReference + verifyResearchEvidence
    const createdFinding = await gql(
      `mutation {
        createResearchFinding(input: {
          demarcationCode: "JHB"
          financialYearEnd: 2025
          title: "ICT Modernisation Investment Indicator"
          summary: "Published IDP outlines core municipal billing and GIS modernisation priorities."
          domain: technology_landscape
          severity: elevated
          isSynthetic: true
          evidence: [{
            documentId: "${docId}"
            sourceType: research_document
            sourceTitle: "City of Johannesburg IDP 2024/25"
            sourceUrl: "https://www.joburg.org.za/idp-2025.txt"
            pageNumber: 2
            excerpt: "ICT Modernisation Programme"
          }]
        }) {
          id analyticalIndicatorNotice verificationStatus
          evidenceReferences { id pageNumber verificationStatus }
        }
      }`,
      { token: platAdmin },
    );
    expect(createdFinding.errors).toBeUndefined();
    expect(createdFinding.data!.createResearchFinding.analyticalIndicatorNotice).toMatch(
      /indicators for human review/i,
    );
    const evId = createdFinding.data!.createResearchFinding.evidenceReferences[0].id as string;
    expect(createdFinding.data!.createResearchFinding.evidenceReferences[0].pageNumber).toBe(2);

    const verEv = await gql(
      `mutation { verifyResearchEvidence(input: { evidenceId: "${evId}", status: verified, alsoVerifyFinding: true }) { id verificationStatus verifiedBy } }`,
      { token: platAdmin },
    );
    expect(verEv.errors).toBeUndefined();
    expect(verEv.data!.verifyResearchEvidence.verificationStatus).toBe('verified');

    // 3. Municipal Technology Landscape (Confirmed vs Research Hypothesis)
    const sysRes = await gql(
      `mutation {
        upsertTechnologySystem(input: {
          code: "sap_ecc_api_s5"
          productName: "SAP ECC 6.0"
          vendorName: "SAP"
          category: erp
          businessDomain: "Financial Management"
          isSynthetic: true
        }) { id code }
      }`,
      { token: platAdmin },
    );
    expect(sysRes.errors).toBeUndefined();
    const sysId = sysRes.data!.upsertTechnologySystem.id as string;

    const invRes = await gql(
      `mutation {
        upsertMunicipalTechInvestment(input: {
          demarcationCode: "CPT"
          technologySystemId: "${sysId}"
          businessDomain: "Core ERP"
          publishedContractValue: "38500000.00"
          publishedValueCurrency: "ZAR"
          verificationStatus: confirmed
          isSynthetic: true
        }) { id verificationStatus publishedContractValue technologySystem { productName } }
      }`,
      { token: platAdmin },
    );
    expect(invRes.errors).toBeUndefined();
    expect(invRes.data!.upsertMunicipalTechInvestment.verificationStatus).toBe('confirmed');
    expect(invRes.data!.upsertMunicipalTechInvestment.publishedContractValue).toBe('38500000');

    const techForViewer = await gql(
      '{ researchTechnologyLandscape(first: 10, category: erp, verificationStatus: confirmed, includeSynthetic: true) { edges { node { demarcationCode verificationStatus } } } }',
      { token: viewerA, tenant: 'demo-a' },
    );
    expect(techForViewer.errors).toBeUndefined();
    expect(
      (techForViewer.data!.researchTechnologyLandscape.edges as { node: { demarcationCode: string } }[]).some(
        (e) => e.node.demarcationCode === 'CPT',
      ),
    ).toBe(true);

    // 4. Internal Splitz Business Opportunities:
    //    - internal_bd & platform_admin ALLOWED (9-stage lifecycle + Go/No-Go assessment)
    //    - Customer tenant_admin & research_viewer STRICTLY FORBIDDEN!
    const createdOpp = await gql(
      `mutation {
        createBusinessOpportunity(input: {
          code: "OPP-JHB-API-S5"
          demarcationCode: "JHB"
          title: "Billing Reconciliation & Revenue Assurance"
          operationalProblem: "Aged debtor analysis highlights material over-90-day arrears."
          proposedIntervention: "Deploy M360 Revenue diagnostic assurance layer."
          targetProductCode: "revenue"
          estimatedEffort: medium
          isSynthetic: true
        }) { id code stage allowedNextStages confidentialityNotice }
      }`,
      { token: internalBd },
    );
    expect(createdOpp.errors).toBeUndefined();
    const oppId = createdOpp.data!.createBusinessOpportunity.id as string;
    expect(createdOpp.data!.createBusinessOpportunity.stage).toBe('identified');
    expect(createdOpp.data!.createBusinessOpportunity.allowedNextStages).toContain('researching');
    expect(createdOpp.data!.createBusinessOpportunity.confidentialityNotice).toMatch(/INTERNAL SPLITZ/i);

    // Invalid jump identified -> won returns BAD_USER_INPUT
    const invalidJump = await gql(
      `mutation { updateBusinessOpportunity(input: { opportunityId: "${oppId}", stage: won }) { id stage } }`,
      { token: internalBd },
    );
    expect(invalidJump.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Valid transition identified -> researching + Go/No-Go assessment
    const validStep = await gql(
      `mutation { updateBusinessOpportunity(input: { opportunityId: "${oppId}", stage: researching, activityNote: "Started public evidence review." }) { id stage activityHistory { action toStage } } }`,
      { token: internalBd },
    );
    expect(validStep.errors).toBeUndefined();
    expect(validStep.data!.updateBusinessOpportunity.stage).toBe('researching');

    const asmt = await gql(
      `mutation {
        recordOpportunityAssessment(input: {
          opportunityId: "${oppId}"
          commercialScoreNote: "Strong fit with Metro Trading Services Reform indicators."
          riskSummary: "Requires formal municipal read-only data sharing agreement."
          goNoGoRecommendation: go
          recommendedNextSteps: "Deliver executive public-data research dossier."
        }) { id goNoGoRecommendation assessedBy }
      }`,
      { token: platAdmin },
    );
    expect(asmt.errors).toBeUndefined();
    expect(asmt.data!.recordOpportunityAssessment.goNoGoRecommendation).toBe('go');

    // Customer roles MUST receive FORBIDDEN on internal Business Opportunities (Phase 2 §17 & §20)
    for (const customerToken of [tenantAdminA, viewerA]) {
      const deniedRead = await gql('{ businessOpportunities(first: 5) { edges { node { id } } } }', {
        token: customerToken,
        tenant: 'demo-a',
      });
      expect(deniedRead.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

      const deniedCreate = await gql(
        `mutation {
          createBusinessOpportunity(input: {
            code: "OPP-DENIED-1"
            demarcationCode: "JHB"
            title: "Should Be Denied"
            operationalProblem: "Customer role should never create internal commercial opportunities."
            proposedIntervention: "Must be blocked by CASL PoliciesGuard."
            targetProductCode: "research"
          }) { id }
        }`,
        { token: customerToken, tenant: 'demo-a' },
      );
      expect(deniedCreate.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }

    // 5. Sprint 6 Multi-Section Executive Dossier report queuing & validation
    const dossierRes = await gql(
      `mutation {
        requestResearchExport(input: {
          format: xlsx
          dataset: "research_municipal_dossier"
          filter: { demarcationCode: "JHB", financialYearEnd: 2023 }
        }) { id dataset format status }
      }`,
      { token: viewerA, tenant: 'demo-a', idempotencyKey: 's6-dossier-jhb-2023-xlsx' },
    );
    expect(dossierRes.errors).toBeUndefined();
    expect(dossierRes.data!.requestResearchExport.dataset).toBe('research_municipal_dossier');
    expect(dossierRes.data!.requestResearchExport.format).toBe('xlsx');

    const badDataset = await gql(
      `mutation {
        requestResearchExport(input: { format: csv, dataset: "unapproved_table" }) { id }
      }`,
      { token: viewerA, tenant: 'demo-a', idempotencyKey: 's6-bad-ds' },
    );
    expect(badDataset.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');
  });
});
