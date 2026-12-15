import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createPlatformClient,
  createTenantClient,
  DEMO_TENANTS,
  Prisma,
  ScopeType,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { QueueName } from '@m360/shared-types';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';
import { parse as parseYaml } from 'yaml';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

type GqlBody = {
  data?: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string } }[];
};

interface TestKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: Record<string, unknown>;
}

interface AuthzMatrixFile {
  public_operations: string[];
  operations: Record<string, Record<string, 'allow' | 'deny'>>;
}

async function makeKey(kid: string): Promise<TestKey> {
  const jose = await import('jose');
  const { publicKey, privateKey } = await jose.generateKeyPair('RS256');
  const publicJwk = (await jose.exportJWK(publicKey)) as Record<string, unknown>;
  publicJwk['kid'] = kid;
  publicJwk['alg'] = 'RS256';
  publicJwk['use'] = 'sig';
  return { kid, privateKey, publicJwk };
}

/**
 * Blocking CI security harness (E2-5, E2-6, E3-1, E3-2, E3-3, E4-1, E4-5, E4-6):
 * - Schema-driven cross-tenant isolation across every non-public GraphQL operation
 * - Blocking YAML authorisation matrix (role × operation) + Layer-3 CASL org_unit scoping
 * - OIDC expiry, MFA assertions, per-tenant mfa_policy, and live JWKS rotation
 * - Transactional audit chain, Idempotency-Key replay/conflict, and tenant-scoped DLQ replay
 */
describe('Cross-tenant, OIDC/MFA, CASL authorisation matrix, audit, idempotency and DLQ (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';
  const MATRIX_PATH = resolve(__dirname, '..', '..', '..', 'tests', 'security', 'authorisation-matrix.yaml');
  const MATRIX = parseYaml(readFileSync(MATRIX_PATH, 'utf8')) as AuthzMatrixFile;
  const PUBLIC_OPERATIONS = new Set(MATRIX.public_operations);

  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let key1: TestKey;
  let key2: TestKey;
  let activeJwks: Record<string, unknown>[];
  let app: NestExpressApplication;
  let valkeyConnection: { host: string; port: number; password: string };

  async function signToken(
    claims: Record<string, unknown>,
    opts: { key?: TestKey; issuer?: string; audience?: string; expiresIn?: string } = {},
  ): Promise<string> {
    const jose = await import('jose');
    const signingKey = opts.key ?? key1;
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: signingKey.kid })
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience(opts.audience ?? AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'test-sub')
      .setIssuedAt()
      .setExpirationTime(opts.expiresIn ?? '5m')
      .sign(signingKey.privateKey);
  }

  async function gql(
    query: string,
    opts: {
      token?: string;
      tenant?: string;
      idempotencyKey?: string;
      variables?: Record<string, unknown>;
    } = {},
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer()).post('/graphql');
    if (opts.token) req = req.set('authorization', `Bearer ${opts.token}`);
    if (opts.tenant) req = req.set('x-m360-tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('idempotency-key', opts.idempotencyKey);
    const res = await req.send({ query, variables: opts.variables }).expect(200);
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    [db, valkey, key1, key2] = await Promise.all([
      startPlatformTestDatabase({ seedDemo: true }),
      startValkey(),
      makeKey('ci-key-1'),
      makeKey('ci-key-2'),
    ]);
    activeJwks = [key1.publicJwk];
    valkeyConnection = {
      host: valkey.getHost(),
      port: valkey.getMappedPort(6379),
      password: VALKEY_TEST_PASSWORD,
    };

    jwksServer = createServer((req, res) => {
      if (req.url === '/protocol/openid-connect/certs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: activeJwks }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolveListen) => {
      jwksServer.listen(0, '127.0.0.1', resolveListen);
    });
    const { port } = jwksServer.address() as AddressInfo;

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkeyConnection.host,
      VALKEY_PORT: String(valkeyConnection.port),
      VALKEY_PASSWORD: valkeyConnection.password,
      RATE_LIMIT_PER_MINUTE: '1000',
      OIDC_ISSUER_URL: ISSUER,
      OIDC_JWKS_URI: `http://127.0.0.1:${port}/protocol/openid-connect/certs`,
      OIDC_AUDIENCE: AUDIENCE,
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolveClose) => {
      jwksServer.close(() => {
        resolveClose();
      });
    });
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('covers every non-public GraphQL operation in authorisation-matrix.yaml and blocks unauthenticated calls', async () => {
    const schemaRes = await gql(`{
      __schema {
        queryType { fields { name } }
        mutationType { fields { name } }
      }
    }`);
    const queryNames = (schemaRes.data!.__schema.queryType.fields as { name: string }[]).map((f) => f.name);
    const mutationNames = ((schemaRes.data!.__schema.mutationType?.fields ?? []) as { name: string }[]).map(
      (f) => f.name,
    );
    const protectedOps = [...queryNames, ...mutationNames].filter((n) => !PUBLIC_OPERATIONS.has(n)).sort();
    const matrixOps = Object.keys(MATRIX.operations).sort();
    expect(protectedOps).toEqual(matrixOps);

    const samples: Record<string, string> = {
      me: '{ me { subject } }',
      tenant: '{ tenant { slug } }',
      orgUnits: '{ orgUnits(first: 5) { edges { node { id } } } }',
      orgUnit: '{ orgUnit(id: "019b1000-0000-7000-8000-000000000001") { id } }',
      createOrgUnit:
        'mutation { createOrgUnit(input: { code: "NOAUTH", name: "No Auth", kind: department }) { id } }',
      auditEvents: '{ auditEvents(first: 5) { edges { node { id } } } }',
      verifyAuditChain: '{ verifyAuditChain { valid } }',
      deadLetterJobs: '{ deadLetterJobs(queue: domain_events, first: 5) { edges { node { id } } } }',
      replayDeadLetterJob:
        'mutation { replayDeadLetterJob(input: { queue: domain_events, jobId: "nonexistent" }) { replayed } }',
      configurationSchemas: '{ configurationSchemas(first: 5) { edges { node { schemaRef } } } }',
      configurationItems: '{ configurationItems(first: 5) { edges { node { id } } } }',
      configurationVersion: '{ configurationVersion(id: "019b1000-0000-7000-8000-000000000001") { id } }',
      resolveConfiguration:
        '{ resolveConfiguration(domain: "profile", key: "profile.main") { configVersionId } }',
      dryRunConfigurationVersion:
        '{ dryRunConfigurationVersion(id: "019b1000-0000-7000-8000-000000000001") { valid } }',
      exportConfigurationPack: '{ exportConfigurationPack { packId } }',
      createConfigVersion:
        'mutation { createConfigVersion(input: { domain: "retention", key: "retention.noauth", schemaRef: "m360.config.retention.v1", effectiveFrom: "2026-07-01", body: { auditDays: 365, bronzeDays: 90, silverDays: 180, evidenceDays: 365, archiveAction: "retain" } }) { id } }',
      submitConfigVersion:
        'mutation { submitConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1 }) { id } }',
      decideConfigVersion:
        'mutation { decideConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1, decision: approved, reason: "noauth" }) { id } }',
      retireConfigVersion:
        'mutation { retireConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1, reason: "noauth" }) { id } }',
      importConfigPack:
        'mutation { importConfigPack(input: { yaml: "packVersion: 1\\npackId: nope\\ntitle: No\\ngeneratedAt: 2026-01-01\\nitems: []" }) { packId } }',
      geoAreas: '{ geoAreas(first: 5) { edges { node { id } } } }',
      geoArea: '{ geoArea(id: "019b1000-0000-7000-8000-000000000001") { id } }',
      geoAreasAt:
        '{ geoAreasAt(location: { latitude: -33.92, longitude: 25.55 }) { edges { node { id } } } }',
      createGeoArea:
        'mutation { createGeoArea(input: { kind: ward, code: "NOAUTH-W", name: "No Auth Ward" }) { id } }',
      updateGeoArea:
        'mutation { updateGeoArea(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "No Auth" }) { id } }',
      retireGeoArea:
        'mutation { retireGeoArea(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }',
      updateOrgUnit:
        'mutation { updateOrgUnit(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "No Auth" }) { id } }',
      retireOrgUnit:
        'mutation { retireOrgUnit(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }',
      orgUnitMembers:
        '{ orgUnitMembers(orgUnitId: "019b1000-0000-7000-8000-000000000099", first: 5) { edges { node { id } } } }',
      addOrgUnitMember:
        'mutation { addOrgUnitMember(input: { orgUnitId: "019b1000-0000-7000-8000-000000000099", userId: "019b1000-0000-7000-8000-000000000098", membershipRole: member }) { id } }',
      removeOrgUnitMember:
        'mutation { removeOrgUnitMember(input: { orgUnitId: "019b1000-0000-7000-8000-000000000099", userId: "019b1000-0000-7000-8000-000000000098" }) }',
      permissions: '{ permissions(first: 5) { edges { node { code } } } }',
      roles: '{ roles(first: 5) { edges { node { code } } } }',
      createRole:
        'mutation { createRole(input: { code: "noauth_role", name: "No Auth Role", permissions: ["org_unit:read"] }) { id } }',
      updateRole:
        'mutation { updateRole(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "No Auth" }) { id } }',
      deleteRole: 'mutation { deleteRole(id: "019b1000-0000-7000-8000-000000000099") }',
      tenantUsers: '{ tenantUsers(first: 5) { edges { node { id } } } }',
      tenantUser: '{ tenantUser(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      createTenantUser:
        'mutation { createTenantUser(input: { oidcSubject: "noauth-sub", displayName: "No Auth" }) { id } }',
      updateTenantUser:
        'mutation { updateTenantUser(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, displayName: "No Auth" }) { id } }',
      assignUserRole:
        'mutation { assignUserRole(input: { userId: "019b1000-0000-7000-8000-000000000099", roleCode: "analyst" }) { id } }',
      revokeUserRole: 'mutation { revokeUserRole(assignmentId: "019b1000-0000-7000-8000-000000000099") }',
      setRoleAssignmentScopes:
        'mutation { setRoleAssignmentScopes(input: { assignmentId: "019b1000-0000-7000-8000-000000000099", scopes: [] }) { id } }',
      unmaskUserIdentifier:
        'mutation { unmaskUserIdentifier(input: { userId: "019b1000-0000-7000-8000-000000000099", reason: "noauth verification" }) { userId } }',
      platformModules: '{ platformModules { edges { node { code } } } }',
      platformTenants: '{ platformTenants(first: 5) { edges { node { id } } } }',
      platformTenant: '{ platformTenant(id: "019b1000-0000-7000-8000-000000000001") { id } }',
      createPlatformTenant:
        'mutation { createPlatformTenant(input: { demarcationCode: "ZZZ999", slug: "noauth-tenant", connectionSecretRef: "TENANT_POOL_DATABASE_URL" }) { id } }',
      updatePlatformTenantStatus:
        'mutation { updatePlatformTenantStatus(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: suspended }) { id } }',
      grantTenantModuleEntitlement:
        'mutation { grantTenantModuleEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", moduleCode: "connect", licenceRef: "LIC-NA" }) { id } }',
      revokeTenantModuleEntitlement:
        'mutation { revokeTenantModuleEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", entitlementId: "019b1000-0000-7000-8000-000000000098" }) { id } }',
      addTenantDomain:
        'mutation { addTenantDomain(input: { tenantId: "019b1000-0000-7000-8000-000000000099", hostname: "noauth.demo.local" }) { id } }',
      removeTenantDomain:
        'mutation { removeTenantDomain(input: { tenantId: "019b1000-0000-7000-8000-000000000099", domainId: "019b1000-0000-7000-8000-000000000097" }) { id } }',
      updateTenantModuleLicenceStatus:
        'mutation { updateTenantModuleLicenceStatus(input: { tenantId: "019b1000-0000-7000-8000-000000000099", entitlementId: "019b1000-0000-7000-8000-000000000098", expectedVersion: 1, status: suspended }) { id } }',
      setTenantFeatureEntitlement:
        'mutation { setTenantFeatureEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", featureCode: "research.finance_benchmarks", enabled: true }) { id } }',
      securityEvents: '{ securityEvents(first: 5) { edges { node { id } } } }',
      notifications: '{ notifications(first: 5) { edges { node { id } } } }',
      unreadNotificationCount: '{ unreadNotificationCount }',
      notificationPreferences: '{ notificationPreferences { id category } }',
      sendNotification:
        'mutation { sendNotification(input: { recipientSubject: "noauth-u", channel: in_app, category: "ops", title: "Hi", body: "Hello" }) { id } }',
      markNotificationRead:
        'mutation { markNotificationRead(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      markAllNotificationsRead: 'mutation { markAllNotificationsRead }',
      updateNotificationPreference:
        'mutation { updateNotificationPreference(input: { category: "ops", inAppEnabled: true, emailEnabled: false }) { id } }',
      documents: '{ documents(first: 5) { edges { node { id } } } }',
      document: '{ document(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      deleteDocument:
        'mutation { deleteDocument(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }',
      jobExecutions: '{ jobExecutions(first: 5) { edges { node { id } } } }',
      researchMunicipalities: '{ researchMunicipalities(first: 5) { edges { node { demarcationCode } } } }',
      researchMunicipalityProfile:
        '{ researchMunicipalityProfile(demarcationCode: "JHB") { municipality { demarcationCode } } }',
      researchIndicatorDefinitions: '{ researchIndicatorDefinitions(first: 5) { edges { node { code } } } }',
      researchIndicators:
        '{ researchIndicators(first: 5, filter: { demarcationCodes: ["JHB"], financialYears: [2023] }) { edges { node { id } } } }',
      researchBudgetVsActual:
        '{ researchBudgetVsActual(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode } }',
      researchAgedDebtors:
        '{ researchAgedDebtors(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode } }',
      researchAgedCreditors:
        '{ researchAgedCreditors(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode } }',
      researchTrends:
        '{ researchTrends(demarcationCode: "JHB", fromYear: 2022, toYear: 2023) { demarcationCode } }',
      researchDataQualityReport: '{ researchDataQualityReport(first: 5) { edges { node { id } } } }',
      researchPipelineStatus: '{ researchPipelineStatus { name } }',
      triggerPublicMfaSync:
        'mutation { triggerPublicMfaSync(input: { cube: "repmaint_v2", financialYearEnd: 2023 }) { jobId } }',
      requestResearchExport:
        'mutation { requestResearchExport(input: { format: csv, dataset: "research_indicators" }) { id } }',
      researchExports: '{ researchExports(first: 5) { edges { node { id } } } }',
      researchDataSources: '{ researchDataSources(first: 5) { edges { node { code } } } }',
      researchDataSource: '{ researchDataSource(code: "nt_municipal_finance_api") { code } }',
      registerDataSource:
        'mutation { registerDataSource(input: { code: "noauth_src", name: "No Auth Source", publishingOrganisation: "Org", category: public_finance, baseUrl: "https://example.gov.za/api", allowedHosts: ["example.gov.za"], dataFormat: "JSON", integrationType: rest_api, publicationFrequency: "Annual", ownershipClass: public_attributed, usageTerms: "Public terms of use for testing." }) { id } }',
      updateDataSource:
        'mutation { updateDataSource(input: { id: "019b1000-0000-7000-8000-000000000099", enabled: false }) { id } }',
      researchDatasets: '{ researchDatasets(first: 5) { edges { node { code } } } }',
      researchDatasetVersions:
        '{ researchDatasetVersions(datasetId: "019b1000-0000-7000-8000-000000000099") { id } }',
      syncDataSourceMetadata:
        'mutation { syncDataSourceMetadata(input: { dataSourceCode: "nt_municipal_finance_api" }) { jobId } }',
      startResearchImport:
        'mutation { startResearchImport(input: { dataSourceCode: "nt_municipal_finance_api", datasetCode: "repmaint_v2", demarcationCodes: ["JHB"], financialYears: [2023] }) { id } }',
      cancelResearchImportJob:
        'mutation { cancelResearchImportJob(jobId: "019b1000-0000-7000-8000-000000000099") { id } }',
      retryResearchImportJob:
        'mutation { retryResearchImportJob(jobId: "019b1000-0000-7000-8000-000000000099") { id } }',
      researchImportJobs: '{ researchImportJobs(first: 5) { edges { node { id } } } }',
      researchRejectedRecords: '{ researchRejectedRecords(first: 5) { edges { node { id } } } }',
      researchFinancialPeriods: '{ researchFinancialPeriods(first: 5) { id periodLabel } }',
      researchFinancialSummary:
        '{ researchFinancialSummary(demarcationCode: "JHB", financialYearEnd: 2023) { periodLabel } }',
      researchIngestionMetrics: '{ researchIngestionMetrics { totalSources totalSilverRows } }',
      triggerIncrementalSync:
        'mutation { triggerIncrementalSync(input: { dataSourceCode: "nt_municipal_finance_api" }) { jobId } }',
      triageRejectedRecord:
        'mutation { triageRejectedRecord(input: { id: "019b1000-0000-7000-8000-000000000099", status: dismissed }) { id } }',
      updateDataSourceSchedule:
        'mutation { updateDataSourceSchedule(input: { id: "019b1000-0000-7000-8000-000000000099", syncScheduleCron: "0 2 * * *", autoIncrementalSync: true }) { id } }',
      researchNationalOverview:
        '{ researchNationalOverview(financialYearEnd: 2023) { financialYearEnd activeMetrosCount } }',
      researchRevenueExpenditureAnalysis:
        '{ researchRevenueExpenditureAnalysis(demarcationCode: "JHB", financialYearEnd: 2023, flowClass: revenue) { demarcationCode } }',
      researchInfrastructureIntelligence:
        '{ researchInfrastructureIntelligence(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode } }',
      refreshResearchViews: 'mutation { refreshResearchViews(concurrently: true) { jobId } }',
      researchBenchmarks:
        '{ researchBenchmarks(metricCode: "finance.operating_revenue", financialYearEnd: 2023) { distribution { sampleSize } } }',
      researchMunicipalityMapPoints:
        '{ researchMunicipalityMapPoints(financialYearEnd: 2023) { demarcationCode centroidLat } }',
      researchProcurementProcesses:
        '{ researchProcurementProcesses(first: 5) { edges { node { id ocid } } } }',
      researchProcurementProcess: '{ researchProcurementProcess(ocid: "ocds-9t57fa-missing") { id ocid } }',
      researchSuppliers: '{ researchSuppliers(first: 5) { edges { node { id legalName } } } }',
      researchSupplierProfile:
        '{ researchSupplierProfile(id: "019b1000-0000-7000-8000-000000000099") { supplier { id } } }',
      triggerOcdsProcurementSync:
        'mutation { triggerOcdsProcurementSync(input: { dateFrom: "2026-11-01", dateTo: "2026-12-01" }) { jobId } }',
      triggerBenchmarkComputation: 'mutation { triggerBenchmarkComputation { jobId } }',
      researchDocuments: '{ researchDocuments(first: 5) { edges { node { id title } } } }',
      registerResearchDocument:
        'mutation { registerResearchDocument(input: { title: "Unauth Doc", publisher: "City", documentCategory: idp, sourceUrl: "https://example.gov.za/idp.pdf" }) { id } }',
      verifyResearchDocument:
        'mutation { verifyResearchDocument(input: { documentId: "019b1000-0000-7000-8000-000000000099", status: verified }) { id } }',
      researchFindings: '{ researchFindings(first: 5) { edges { node { id title } } } }',
      createResearchFinding:
        'mutation { createResearchFinding(input: { title: "Unauth Finding", summary: "Analytical indicator summary text.", domain: financial_health }) { id } }',
      addResearchEvidence:
        'mutation { addResearchEvidence(input: { findingId: "019b1000-0000-7000-8000-000000000099", sourceType: research_document, sourceTitle: "IDP", sourceUrl: "https://example.gov.za/idp.pdf", pageNumber: 1 }) { id } }',
      verifyResearchEvidence:
        'mutation { verifyResearchEvidence(input: { evidenceId: "019b1000-0000-7000-8000-000000000099", status: verified }) { id } }',
      researchTechnologyLandscape:
        '{ researchTechnologyLandscape(first: 5) { edges { node { id demarcationCode } } } }',
      upsertTechnologySystem:
        'mutation { upsertTechnologySystem(input: { code: "unauth_sys", productName: "Sys", vendorName: "Vendor", category: erp, businessDomain: "Finance" }) { id } }',
      upsertMunicipalTechInvestment:
        'mutation { upsertMunicipalTechInvestment(input: { demarcationCode: "JHB", technologySystemId: "019b1000-0000-7000-8000-000000000099", businessDomain: "Finance" }) { id } }',
      businessOpportunities: '{ businessOpportunities(first: 5) { edges { node { id code } } } }',
      createBusinessOpportunity:
        'mutation { createBusinessOpportunity(input: { code: "UNAUTH-1", demarcationCode: "JHB", title: "Unauth Opp", operationalProblem: "Operational problem detail text.", proposedIntervention: "Proposed M360 intervention detail text.", targetProductCode: "research" }) { id } }',
      updateBusinessOpportunity:
        'mutation { updateBusinessOpportunity(input: { opportunityId: "019b1000-0000-7000-8000-000000000099", stage: researching }) { id } }',
      recordOpportunityAssessment:
        'mutation { recordOpportunityAssessment(input: { opportunityId: "019b1000-0000-7000-8000-000000000099", commercialScoreNote: "Score note text.", riskSummary: "Risk summary text.", goNoGoRecommendation: hold, recommendedNextSteps: "Next steps text." }) { id } }',
      sourceSystems: '{ sourceSystems(first: 5) { edges { node { id code } } } }',
      sourceSystem: '{ sourceSystem(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      registerSourceSystem:
        'mutation { registerSourceSystem(input: { code: "unauth-ss", name: "Unauth", category: crm, vendor: "Sim", authoritativeDomains: ["service_requests"], integrationMethods: ["rest_api"] }) { id } }',
      updateSourceSystem:
        'mutation { updateSourceSystem(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "X" }) { id } }',
      connectors: '{ connectors(first: 5) { edges { node { id code } } } }',
      connector: '{ connector(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      registerConnector:
        'mutation { registerConnector(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "unauth-c", name: "Unauth C", connectorType: csv_file, targetEntity: "service_request", configJson: { delimiter: "," } }) { id } }',
      updateConnectorConfiguration:
        'mutation { updateConnectorConfiguration(input: { connectorId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "X" }) { id } }',
      testConnector:
        'mutation { testConnector(connectorId: "019b1000-0000-7000-8000-000000000099") { connected } }',
      startSynchronization:
        'mutation { startSynchronization(input: { connectorId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      pauseSynchronization:
        'mutation { pauseSynchronization(connectorId: "019b1000-0000-7000-8000-000000000099") { id } }',
      resumeSynchronization:
        'mutation { resumeSynchronization(connectorId: "019b1000-0000-7000-8000-000000000099") { id } }',
      retrySynchronization:
        'mutation { retrySynchronization(executionId: "019b1000-0000-7000-8000-000000000099") { id } }',
      integrationHealth: '{ integrationHealth { totalSourceSystems totalConnectors } }',
      syncExecutions: '{ syncExecutions(first: 5) { edges { node { id status } } } }',
      integrationEvents: '{ integrationEvents(first: 5) { edges { node { id externalDeliveryId } } } }',
      sourceSchemas: '{ sourceSchemas(first: 5) { edges { node { id code } } } }',
      createSourceSchema:
        'mutation { createSourceSchema(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "unauth-sch", entityName: "service_request", fieldsJson: [{ name: "id", dataType: "string", required: true, nullable: false, hasDefault: false }] }) { id } }',
      createSchemaVersion:
        'mutation { createSchemaVersion(input: { sourceSchemaId: "019b1000-0000-7000-8000-000000000099", fieldsJson: [{ name: "id", dataType: "string", required: true, nullable: false, hasDefault: false }] }) { id } }',
      activateSchemaVersion:
        'mutation { activateSchemaVersion(input: { schemaVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      mappingDefinitions: '{ mappingDefinitions(first: 5) { edges { node { id code } } } }',
      mappingPreview:
        '{ mappingPreview(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099", sampleRecords: [{ ticket_no: "T-1" }] }) { configValid totalRecords } }',
      createMappingDefinition:
        'mutation { createMappingDefinition(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "unauth-map", name: "Unauth Map", targetEntity: service_request, configJson: { targetEntity: "service_request", fields: [{ sourcePath: "id", targetField: "externalReference", targetType: "string", required: true }] } }) { id } }',
      createMappingVersion:
        'mutation { createMappingVersion(input: { mappingDefinitionId: "019b1000-0000-7000-8000-000000000099", configJson: { targetEntity: "service_request", fields: [{ sourcePath: "id", targetField: "externalReference", targetType: "string", required: true }] } }) { id } }',
      testMapping:
        'mutation { testMapping(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099", sampleRecords: [{ ticket_no: "T-1" }] }) { configValid } }',
      activateMappingVersion:
        'mutation { activateMappingVersion(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      canonicalServiceRequests:
        '{ canonicalServiceRequests(first: 5) { edges { node { id externalReference } } } }',
      canonicalWorkOrders: '{ canonicalWorkOrders(first: 5) { edges { node { id externalWorkOrderRef } } } }',
      canonicalAssetReferences:
        '{ canonicalAssetReferences(first: 5) { edges { node { id externalAssetRef } } } }',
      canonicalServiceEvents: '{ canonicalServiceEvents(first: 5) { edges { node { id eventType } } } }',
      validationRules: '{ validationRules(first: 5) { edges { node { id code } } } }',
      createValidationRule:
        'mutation { createValidationRule(input: { code: "DQ-UNAUTH", name: "Unauth Rule", targetEntity: service_request, dimension: completeness, definitionJson: { kind: "required_field", field: "externalReference" } }) { id } }',
      dataQualitySummary: '{ dataQualitySummary { totalReports openRejectedRecords accuracyScore } }',
      validationResults: '{ validationResults(first: 5) { edges { node { id ruleCode } } } }',
      rejectedRecords: '{ rejectedRecords(first: 5) { edges { node { id status } } } }',
      reprocessRejectedRecord:
        'mutation { reprocessRejectedRecord(input: { rejectedRecordId: "019b1000-0000-7000-8000-000000000099", correctedPayloadJson: { ticket_no: "T-1" } }) { succeeded } }',
      dismissRejectedRecord:
        'mutation { dismissRejectedRecord(input: { rejectedRecordId: "019b1000-0000-7000-8000-000000000099", reason: "Dismissed during unauth check" }) { id } }',
      runBronzeToSilverTransform:
        'mutation { runBronzeToSilverTransform(input: { syncExecutionId: "019b1000-0000-7000-8000-000000000099" }) { queued } }',
      reconciliationDefinitions: '{ reconciliationDefinitions(first: 5) { edges { node { id code } } } }',
      reconciliationRuns: '{ reconciliationRuns(first: 5) { edges { node { id status } } } }',
      reconciliationResults: '{ reconciliationResults(first: 5) { edges { node { id classification } } } }',
      matchingCandidates: '{ matchingCandidates(first: 5) { edges { node { id status } } } }',
      createReconciliationDefinition:
        'mutation { createReconciliationDefinition(input: { code: "unauth-recon", name: "Unauth Recon", sourceSystemId: "019b1000-0000-7000-8000-000000000098", destinationSystemId: "019b1000-0000-7000-8000-000000000099", businessDomain: "service_delivery", sourceEntityType: service_request, destinationEntityType: work_order }) { id } }',
      runReconciliation:
        'mutation { runReconciliation(input: { reconciliationDefinitionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      reviewMatchCandidate:
        'mutation { reviewMatchCandidate(input: { candidateId: "019b1000-0000-7000-8000-000000000099", decision: approved_match, reviewNote: "Verified during unauth check" }) { id } }',
      businessRules: '{ businessRules(first: 5) { edges { node { id code } } } }',
      ruleVersions:
        '{ ruleVersions(businessRuleId: "019b1000-0000-7000-8000-000000000099", first: 5) { edges { node { id versionNumber } } } }',
      ruleSimulationResults:
        '{ ruleSimulationResults(first: 5) { edges { node { id totalFactsEvaluated } } } }',
      createBusinessRule:
        'mutation { createBusinessRule(input: { code: "UNAUTH-R1", name: "Unauth Rule", ruleConfigJson: { targetFactType: "reconciliation_result", conditions: { field: "classification", operator: "EQUALS", value: "unmatched" }, action: { type: "create_exception", category: "reconciliation_gap" } } }) { id } }',
      simulateBusinessRule:
        'mutation { simulateBusinessRule(input: { ruleVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      publishBusinessRule:
        'mutation { publishBusinessRule(input: { ruleVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      deactivateBusinessRule:
        'mutation { deactivateBusinessRule(businessRuleId: "019b1000-0000-7000-8000-000000000099") { id } }',
      evaluateBusinessRules: 'mutation { evaluateBusinessRules { queued } }',
      exceptions: '{ exceptions(first: 5) { edges { node { id exceptionRef } } } }',
      exception: '{ exception(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      exceptionHistory:
        '{ exceptionHistory(exceptionId: "019b1000-0000-7000-8000-000000000099") { id toStatus } }',
      exceptionSummary: '{ exceptionSummary { totalCount openCount } }',
      assignException:
        'mutation { assignException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", assignedTo: "investigator-1" }) { id } }',
      reassignException:
        'mutation { reassignException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", assignedTo: "investigator-2" }) { id } }',
      addInvestigationNote:
        'mutation { addInvestigationNote(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", note: "Unauth note check" }) { id } }',
      resolveException:
        'mutation { resolveException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", resolutionReason: "Resolved in unauth", correctiveAction: "Action recorded" }) { id } }',
      verifyException:
        'mutation { verifyException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", verificationNote: "Verified in unauth" }) { id } }',
      reopenException:
        'mutation { reopenException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", reason: "Reopen in unauth" }) { id } }',
      classifyFalsePositive:
        'mutation { classifyFalsePositive(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", reason: "False positive unauth" }) { id } }',
      workflowDefinitions: '{ workflowDefinitions(first: 5) { edges { node { id code } } } }',
      workflowInstances: '{ workflowInstances(first: 5) { edges { node { id currentStateCode } } } }',
      createWorkflowDefinition:
        'mutation { createWorkflowDefinition(input: { code: "unauth-wf", name: "Unauth WF", entityType: exception, configJson: { states: [{ stateCode: "open", displayName: "Open", isInitial: true, isTerminal: false }, { stateCode: "closed", displayName: "Closed", isInitial: false, isTerminal: true }], transitions: [{ actionCode: "close", displayName: "Close", fromStateCode: "open", toStateCode: "closed", requiredRoles: ["tenant_admin"] }] } }) { id } }',
      startWorkflowInstance:
        'mutation { startWorkflowInstance(input: { workflowDefinitionId: "019b1000-0000-7000-8000-000000000099", entityType: exception, entityId: "019b1000-0000-7000-8000-000000000098", entityRef: "EXC-UNAUTH" }) { id } }',
      executeWorkflowTransition:
        'mutation { executeWorkflowTransition(input: { workflowInstanceId: "019b1000-0000-7000-8000-000000000099", actionCode: "assign", expectedVersion: 1 }) { id } }',
      slaPolicies: '{ slaPolicies(first: 5) { edges { node { id code } } } }',
      slaClocks: '{ slaClocks(first: 5) { edges { node { id status } } } }',
      slaBreaches: '{ slaBreaches(first: 5) { edges { node { id status } } } }',
      escalationHistory: '{ escalationHistory(first: 5) { edges { node { id level } } } }',
      configureSLAPolicy:
        'mutation { configureSLAPolicy(input: { code: "SLA-UNAUTH", name: "Unauth SLA", category: exception_resolution, configJson: { clockMode: "business_hours", calendar: {}, targets: [{ severityOrPriority: "high", responseTargetMinutes: 60, resolutionTargetMinutes: 240 }] } }) { id } }',
      pauseSlaClock:
        'mutation { pauseSlaClock(input: { slaClockId: "019b1000-0000-7000-8000-000000000099", reason: "Paused unauth" }) { id } }',
      resumeSlaClock:
        'mutation { resumeSlaClock(input: { slaClockId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      configureEscalationPolicy:
        'mutation { configureEscalationPolicy(input: { code: "ESC-UNAUTH", name: "Unauth Esc", slaCategory: exception_resolution, configJson: { levels: [{ level: 1, name: "L1", triggerOn: "breached", targetRole: "tenant_admin", targetGroup: "OPS", channels: ["in_app"] }] } }) { id } }',
      runSlaMonitoringPass: 'mutation { runSlaMonitoringPass { queued } }',
      acknowledgeEscalation:
        'mutation { acknowledgeEscalation(input: { escalationId: "019b1000-0000-7000-8000-000000000099", note: "Ack unauth" }) { id } }',
      revenueOverview: '{ revenueOverview { totalAccounts totalMeters } }',
      revenueCustomerAccounts:
        '{ revenueCustomerAccounts(first: 5) { edges { node { id accountNumber } } } }',
      revenueCustomerAccount:
        '{ revenueCustomerAccount(id: "019b1000-0000-7000-8000-000000000099") { id accountNumber } }',
      upsertRevenueCustomerAccount:
        'mutation { upsertRevenueCustomerAccount(input: { accountNumber: "ACC-UNAUTH", accountHolderName: "Unauth Holder", accountHolderType: residential, effectiveFrom: "2026-07-01" }) { id } }',
      revenueProperties: '{ revenueProperties(first: 5) { edges { node { id propertyKey } } } }',
      upsertRevenueProperty:
        'mutation { upsertRevenueProperty(input: { propertyKey: "PROP-UNAUTH", erfNumber: "ERF-1", propertyCategory: residential, effectiveFrom: "2026-07-01" }) { id } }',
      revenueMeters: '{ revenueMeters(first: 5) { edges { node { id meterNumber } } } }',
      upsertRevenueMeter:
        'mutation { upsertRevenueMeter(input: { meterNumber: "MTR-UNAUTH", serviceType: water, meterKind: conventional, unitOfMeasure: "kL" }) { id } }',
      revenueTariffs: '{ revenueTariffs { id code } }',
      createRevenueTariff:
        'mutation { createRevenueTariff(input: { code: "TRF-UNAUTH", name: "Unauth Tariff", serviceType: water, customerCategory: residential, unitOfMeasure: "kL", effectiveFrom: "2026-07-01", components: [{ sortOrder: 1, componentKind: flat_unit, label: "Flat", rateZar: "20.00", unitOfMeasure: "kL" }] }) { id } }',
      calculateRevenueTariffQuote:
        '{ calculateRevenueTariffQuote(input: { tariffId: "019b1000-0000-7000-8000-000000000099", asOfDate: "2026-07-15", consumptionUnits: "10" }) { totalInclVatZar } }',
      importSyntheticRevenueBaseline:
        'mutation { importSyntheticRevenueBaseline(input: { accountCount: 4 }) { accountsImported } }',
      revenueBillingPeriods: '{ revenueBillingPeriods { id periodCode billingRecordCount } }',
      revenueMeterReadings: '{ revenueMeterReadings(first: 5) { edges { node { id meterNumber } } } }',
      revenueConsumptionRecords:
        '{ revenueConsumptionRecords(first: 5) { edges { node { id consumptionUnits } } } }',
      revenueBillingRecords:
        '{ revenueBillingRecords(first: 5) { edges { node { id billingRef billedAmountInclVatZar } } } }',
      revenuePayments: '{ revenuePayments(first: 5) { edges { node { id paymentRef amountZar } } } }',
      revenueVendingTransactions:
        '{ revenueVendingTransactions(first: 5) { edges { node { id tokenRef unitsVended } } } }',
      revenueReconciliationSummary:
        '{ revenueReconciliationSummary(periodCode: "2026-07") { periodCode totalFindings } }',
      importSyntheticRevenueTransactions:
        'mutation { importSyntheticRevenueTransactions { billingPeriodsImported } }',
      triggerRevenueReconciliation:
        'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-07" }) { outboxEventId } }',
      revenueControlTower:
        '{ revenueControlTower { periodCode netDeduplicatedExposureZar actualRecoveredAmountZar } }',
      revenueAssessments: '{ revenueAssessments(first: 5) { edges { node { id assessmentRef } } } }',
      revenueExposures:
        '{ revenueExposures(first: 5) { edges { node { id stage deduplicatedExposureZar } } } }',
      revenueRecoveries: '{ revenueRecoveries(first: 5) { edges { node { id recoveryRef status } } } }',
      revenueReports: '{ revenueReports(first: 5) { edges { node { id dataset status } } } }',
      runRevenueAssuranceAssessment:
        'mutation { runRevenueAssuranceAssessment(input: { periodCode: "2026-07" }) { exposuresPersisted } }',
      advanceRevenueExposureStage:
        'mutation { advanceRevenueExposureStage(input: { exposureId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, targetStage: under_investigation }) { id } }',
      recordRevenueRecovery:
        'mutation { recordRevenueRecovery(input: { financialExposureId: "019b1000-0000-7000-8000-000000000099", confirmedBillingErrorZar: "50.00", authorisedCorrectionZar: "50.00", erpAdjustmentRef: "JRN-MTX", evidenceSummary: "Matrix verification note" }) { id } }',
      verifyRevenueRecovery:
        'mutation { verifyRevenueRecovery(input: { recoveryId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, verifiedAdjustmentZar: "50.00", confirmedRecoverableAmountZar: "50.00", actualRecoveredAmountZar: "50.00", verificationNote: "Matrix independent verification note" }) { id } }',
      requestRevenueReport:
        'mutation { requestRevenueReport(input: { dataset: revenue_control_tower_executive, format: csv }) { id status } }',
      integrationControlTower:
        '{ integrationControlTower { registeredSourceSystems activeConnectors openExceptions } }',
      connectReports: '{ connectReports(first: 5) { edges { node { id dataset status } } } }',
      requestConnectReport:
        'mutation { requestConnectReport(input: { dataset: connect_control_tower_executive, format: xlsx }) { id status } }',
      serviceOverview: '{ serviceOverview { totalCategories openBacklogCount } }',
      serviceCategories: '{ serviceCategories { id code name domain } }',
      upsertServiceCategory:
        'mutation { upsertServiceCategory(input: { code: "UNAUTH-CAT", name: "Unauth Cat", domain: water }) { id } }',
      serviceStandards: '{ serviceStandards { id standardCode resolutionTargetMinutes } }',
      upsertServiceStandard:
        'mutation { upsertServiceStandard(input: { standardCode: "UNAUTH-STD", name: "Unauth Std", serviceCategoryCode: "WATER", priority: high, acknowledgementTargetMinutes: 30, responseTargetMinutes: 120, resolutionTargetMinutes: 720, staleThresholdHours: 12, effectiveFrom: "2026-07-01" }) { id } }',
      serviceRoutingConfigs: '{ serviceRoutingConfigs { id routingCode responsibleDepartment } }',
      upsertServiceRoutingConfig:
        'mutation { upsertServiceRoutingConfig(input: { routingCode: "UNAUTH-RTE", serviceCategoryCode: "WATER", orgUnitCode: "WATER-ENT", responsibleDepartment: "Water Utility" }) { id } }',
      serviceRequests: '{ serviceRequests(first: 5) { edges { node { id externalReference } } } }',
      serviceRequestIntelligence:
        '{ serviceRequestIntelligence { totalRequestsEvaluated incorrectRoutingCount } }',
      importSyntheticServiceBaseline:
        'mutation { importSyntheticServiceBaseline(input: { metroCode: "NMA" }) { categoriesImported } }',
      governanceOverview: '{ governanceOverview { totalPlans approvedVersions totalObjectives } }',
      strategicPlans: '{ strategicPlans(first: 5) { edges { node { id code name } } } }',
      strategicPlan: '{ strategicPlan(id: "019b1000-0000-7000-8000-000000000099") { id code } }',
      keyPerformanceAreas: '{ keyPerformanceAreas { id code name } }',
      strategicObjectives: '{ strategicObjectives { id code name responsibleDepartment } }',
      strategicProgrammes: '{ strategicProgrammes { id code name status } }',
      createStrategicPlan:
        'mutation { createStrategicPlan(input: { code: "UNAUTH-PLAN", name: "Unauth Plan", planType: idp, cycleStartYear: 2023, cycleEndYear: 2027, initialVersionTitle: "v1", effectiveFrom: "2022-07-01" }) { id } }',
      createStrategicPlanVersion:
        'mutation { createStrategicPlanVersion(input: { strategicPlanId: "019b1000-0000-7000-8000-000000000099", title: "v2", effectiveFrom: "2026-07-01" }) { id } }',
      submitStrategicPlanVersion:
        'mutation { submitStrategicPlanVersion(planVersionId: "019b1000-0000-7000-8000-000000000099") { id } }',
      approveStrategicPlanVersion:
        'mutation { approveStrategicPlanVersion(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", councilResolutionRef: "RES-1" }) { id } }',
      upsertKeyPerformanceArea:
        'mutation { upsertKeyPerformanceArea(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", code: "KPA-U", name: "Unauth KPA" }) { id } }',
      upsertStrategicObjective:
        'mutation { upsertStrategicObjective(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", keyPerformanceAreaId: "019b1000-0000-7000-8000-000000000098", code: "OBJ-U", name: "Unauth Obj", responsibleDepartment: "Finance" }) { id } }',
      upsertStrategicProgramme:
        'mutation { upsertStrategicProgramme(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", code: "PRG-U", name: "Unauth Prg", responsibleDepartment: "Finance" }) { id } }',
      upsertStrategicInitiative:
        'mutation { upsertStrategicInitiative(input: { strategicProgrammeId: "019b1000-0000-7000-8000-000000000099", code: "INIT-U", name: "Unauth Init" }) { id } }',
      linkObjectiveToProgramme:
        'mutation { linkObjectiveToProgramme(input: { strategicObjectiveId: "019b1000-0000-7000-8000-000000000099", strategicProgrammeId: "019b1000-0000-7000-8000-000000000098" }) { id } }',
      importSyntheticGovernanceBaseline:
        'mutation { importSyntheticGovernanceBaseline(input: { metroCode: "NMA" }) { plansImported } }',
      serviceWorkOrders: '{ serviceWorkOrders(first: 5) { edges { node { id externalWorkOrderRef } } } }',
      serviceWorkOrderReconciliation:
        '{ serviceWorkOrderReconciliation { totalRequestsEvaluated totalFindings } }',
      serviceBacklogSnapshots: '{ serviceBacklogSnapshots(limit: 5) { id scopeKey totalOpenCount } }',
      serviceSlaClocks: '{ serviceSlaClocks(limit: 5) { id entityRef status } }',
      serviceEscalations: '{ serviceEscalations(limit: 5) { id entityRef status } }',
      captureServiceBacklogSnapshot:
        'mutation { captureServiceBacklogSnapshot(input: { asOf: "2026-11-15T10:00:00.000Z" }) { id } }',
      runServiceSlaAndEscalationPass:
        'mutation { runServiceSlaAndEscalationPass(input: { asOf: "2026-11-15T10:00:00.000Z" }) { clocksEvaluated } }',
      triggerServiceAssuranceJob:
        'mutation { triggerServiceAssuranceJob(input: { asOf: "2026-11-15T10:00:00.000Z" }) { outboxEventId } }',
      importSyntheticServiceWorkOrders:
        'mutation { importSyntheticServiceWorkOrders(input: { metroCode: "NMA" }) { workOrdersImported } }',
      acknowledgeServiceEscalation:
        'mutation { acknowledgeServiceEscalation(input: { escalationId: "019b1000-0000-7000-8000-000000000099", note: "Unauth ack check" }) { id } }',
      serviceControlTower: '{ serviceControlTower { periodCode totalRequests verifiedResolvedCount } }',
      serviceResolutions: '{ serviceResolutions(limit: 5) { id resolutionRef verificationStatus } }',
      serviceRepeatFailures: '{ serviceRepeatFailures(limit: 5) { id clusterKey occurrenceCount } }',
      servicePerformanceRollups: '{ servicePerformanceRollups(limit: 5) { id scopeType scopeLabel } }',
      serviceCitizenFeedback: '{ serviceCitizenFeedback(limit: 5) { id feedbackRef rating } }',
      serviceReports: '{ serviceReports(first: 5) { edges { node { id dataset status } } } }',
      requestServiceReport:
        'mutation { requestServiceReport(input: { dataset: service_control_tower_executive, format: csv }) { id status } }',
      recordServiceResolution:
        'mutation { recordServiceResolution(input: { resolutionRef: "RES-UNAUTH", serviceRequestId: "019b1000-0000-7000-8000-000000000099", reportedResolutionAt: "2026-11-15T10:00:00.000Z", reportedSummary: "Unauth resolution summary" }) { id } }',
      attachServiceCompletionEvidence:
        'mutation { attachServiceCompletionEvidence(input: { serviceResolutionId: "019b1000-0000-7000-8000-000000000099", evidenceType: photo_after, title: "Unauth photo" }) { id } }',
      reviewServiceCompletionEvidence:
        'mutation { reviewServiceCompletionEvidence(input: { evidenceId: "019b1000-0000-7000-8000-000000000099", reviewStatus: accepted, reviewNote: "Unauth review" }) { id } }',
      verifyServiceResolution:
        'mutation { verifyServiceResolution(input: { resolutionId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, targetStatus: verified, verificationNote: "Unauth verify" }) { id } }',
      detectServiceRepeatFailures: 'mutation { detectServiceRepeatFailures { id clusterKey } }',
      updateServiceRepeatFailureStatus:
        'mutation { updateServiceRepeatFailureStatus(input: { repeatFailureId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: under_review, reviewNote: "Unauth review" }) { id } }',
      computeServicePerformanceRollups:
        'mutation { computeServicePerformanceRollups(input: { periodCode: "2026-11" }) { id scopeType } }',
      recordServiceCitizenFeedback:
        'mutation { recordServiceCitizenFeedback(input: { feedbackRef: "FB-UNAUTH", serviceRequestId: "019b1000-0000-7000-8000-000000000099", channel: web_portal, rating: 4 }) { id } }',
      governanceSdbipOverview:
        '{ governanceSdbipOverview { totalPerformancePlans totalIndicators totalTargets } }',
      performancePlans: '{ performancePlans(first: 5) { edges { node { id code financialYearLabel } } } }',
      indicatorDefinitions:
        '{ indicatorDefinitions(first: 5) { edges { node { id code targetDirection } } } }',
      indicatorBaselines: '{ indicatorBaselines { id indicatorCode financialYearEnd } }',
      indicatorTargets: '{ indicatorTargets { id indicatorCode periodCode } }',
      performanceScorecards: '{ performanceScorecards { id code scorecardType } }',
      createPerformancePlan:
        'mutation { createPerformancePlan(input: { code: "SDBIP-UNAUTH", name: "Unauth SDBIP", planScope: municipal_sdbip, financialYearEnd: 2027, responsibleDepartment: "PMS", initialVersionTitle: "v1 Draft", effectiveFrom: "2026-07-01" }) { id } }',
      createPerformancePlanVersion:
        'mutation { createPerformancePlanVersion(input: { performancePlanId: "019b1000-0000-7000-8000-000000000099", title: "v2 Adjusted", effectiveFrom: "2027-01-01" }) { id } }',
      submitPerformancePlanVersion:
        'mutation { submitPerformancePlanVersion(planVersionId: "019b1000-0000-7000-8000-000000000099") { id } }',
      approvePerformancePlanVersion:
        'mutation { approvePerformancePlanVersion(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", mayorApprovalRef: "MAYOR-1" }) { id } }',
      createIndicatorDefinition:
        'mutation { createIndicatorDefinition(input: { code: "KPI-UNAUTH", name: "Unauth KPI", responsibleDepartment: "Water", measurementType: percentage, targetDirection: higher_is_better, reportingFrequency: quarterly, aggregationMethod: average, unitOfMeasure: "%", calculationMethodology: "Num / Denom * 100", effectiveFrom: "2026-07-01" }) { id } }',
      createIndicatorVersion:
        'mutation { createIndicatorVersion(input: { indicatorDefinitionId: "019b1000-0000-7000-8000-000000000099", calculationMethodology: "Revised method", effectiveFrom: "2027-01-01" }) { id } }',
      configureIndicatorBaseline:
        'mutation { configureIndicatorBaseline(input: { indicatorDefinitionId: "019b1000-0000-7000-8000-000000000099", financialYearEnd: 2026, baselineValue: "75.0000", sourceReference: "APR-2026" }) { id } }',
      configureIndicatorTarget:
        'mutation { configureIndicatorTarget(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", periodType: annual, periodCode: "FY2026/27", periodStart: "2026-07-01", periodEnd: "2027-06-30", targetValue: "85.0000" }) { id } }',
      upsertScorecard:
        'mutation { upsertScorecard(input: { code: "SC-UNAUTH", name: "Unauth Scorecard", scorecardType: municipal_executive, performancePlanVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      importSyntheticSdbipBaseline:
        'mutation { importSyntheticSdbipBaseline(input: { metroCode: "NMA" }) { plansImported indicatorsImported } }',
      indigentOverview:
        '{ indigentOverview { totalPolicies totalHouseholds accountlessHouseholds totalApplications } }',
      indigentPolicies: '{ indigentPolicies { id code deploymentMode } }',
      indigentPolicyVersion:
        '{ indigentPolicyVersion(id: "019b1000-0000-7000-8000-000000000099") { id versionNumber } }',
      indigentHouseholds:
        '{ indigentHouseholds(first: 5, includeUnmasked: false) { edges { node { id householdRef isMasked } } } }',
      indigentHousehold:
        '{ indigentHousehold(id: "019b1000-0000-7000-8000-000000000099", includeUnmasked: false) { id householdRef } }',
      indigentApplications:
        '{ indigentApplications(first: 5, includeUnmasked: false) { edges { node { id applicationRef status } } } }',
      createIndigentPolicy:
        'mutation { createIndigentPolicy(input: { code: "UNAUTH-IND", name: "Unauth Indigent Policy", initialVersionTitle: "v1", effectiveFrom: "2029-07-01", effectiveTo: "2030-07-01", incomeThresholdZar: "4500.00", isDemonstrationPolicy: true, criteria: [{ criteriaCode: "INC-1", category: income, name: "Income Threshold" }] }) { id } }',
      createIndigentPolicyVersion:
        'mutation { createIndigentPolicyVersion(input: { indigentPolicyId: "019b1000-0000-7000-8000-000000000099", title: "v2", effectiveFrom: "2030-07-01", effectiveTo: "2031-07-01", incomeThresholdZar: "4800.00", isDemonstrationPolicy: true, criteria: [{ criteriaCode: "INC-1", category: income, name: "Income Threshold" }] }) { id } }',
      submitIndigentPolicyVersion:
        'mutation { submitIndigentPolicyVersion(policyVersionId: "019b1000-0000-7000-8000-000000000099") { id } }',
      approveIndigentPolicyVersion:
        'mutation { approveIndigentPolicyVersion(input: { policyVersionId: "019b1000-0000-7000-8000-000000000099", expectedRowVersion: 1 }) { id } }',
      upsertIndigentHousehold:
        'mutation { upsertIndigentHousehold(input: { householdRef: "HH-UNAUTH", primaryAddressDisplay: "Site 1 Unauth", wardCode: "Ward 14", accountAssociationMode: informal_no_account, dwellingType: informal_settlement, declaredHouseholdSize: 3 }) { id } }',
      upsertHouseholdMember:
        'mutation { upsertHouseholdMember(input: { householdId: "019b1000-0000-7000-8000-000000000099", memberRef: "MEM-UNAUTH", relationshipToHead: head, fullNameDisplay: "SYNTH Unauth", idType: sa_id, employmentStatus: unemployed }) { id } }',
      createIndigentApplication:
        'mutation { createIndigentApplication(input: { applicationRef: "APP-UNAUTH", householdId: "019b1000-0000-7000-8000-000000000099", channel: walk_in, hasMunicipalAccount: false }) { id } }',
      submitIndigentApplication:
        'mutation { submitIndigentApplication(input: { applicationId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }',
      importSyntheticIndigentBaseline:
        'mutation { importSyntheticIndigentBaseline(input: { metroCode: "NMA" }) { policiesImported householdsImported } }',
      calculationMethodologies:
        '{ calculationMethodologies(first: 5) { edges { node { id code formulaKind } } } }',
      calculationExecutions:
        '{ calculationExecutions(first: 5) { edges { node { id executionRef outcome } } } }',
      performanceResults:
        '{ performanceResults(first: 5) { edges { node { id indicatorCode effectiveOutcome } } } }',
      performanceSubmissions:
        '{ performanceSubmissions(first: 5) { edges { node { id submissionRef status } } } }',
      performanceScorecard:
        '{ performanceScorecard(scorecardId: "019b1000-0000-7000-8000-000000000099", reportingPeriodCode: "FY2026/27") { scorecardId totalIndicators } }',
      budgetPerformance:
        '{ budgetPerformance(financialYearEnd: 2027) { financialYearLabel accountingBasis verifiedRevenueRecoveriesZar } }',
      registerCalculationMethodology:
        'mutation { registerCalculationMethodology(input: { indicatorVersionId: "019b1000-0000-7000-8000-000000000099", code: "METH-UNAUTH", name: "Unauth Method", formulaKind: percentage, sourceKind: m360_service, config: { metricKey: "service_sla_compliance_pct" } }) { id } }',
      calculateIndicator:
        'mutation { calculateIndicator(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", reportingPeriodCode: "Q1", periodStart: "2026-07-01", periodEnd: "2026-09-30", suppliedNumerator: "80", suppliedDenominator: "100" }) { execution { id } } }',
      submitPerformanceResult:
        'mutation { submitPerformanceResult(input: { indicatorResultId: "019b1000-0000-7000-8000-000000000099", narrativeSummary: "Unauth submit" }) { id } }',
      reviewPerformanceResult:
        'mutation { reviewPerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", reviewStage: "departmental_review", decision: approved_for_next_stage, reviewComment: "Unauth review" }) { id } }',
      approvePerformanceResult:
        'mutation { approvePerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", approvalComment: "Unauth approve" }) { id } }',
      restatePerformanceResult:
        'mutation { restatePerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", revisedValue: "81.0000", restatementReason: "Unauth restatement", supportingEvidenceRef: "EV-1", requestedBy: "other-requester" }) { adjustment { id } } }',
      triggerGovernanceCalculationJob:
        'mutation { triggerGovernanceCalculationJob(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", reportingPeriodCode: "Q1", periodStart: "2026-07-01", periodEnd: "2026-09-30" }) { queued } }',
      importSyntheticGovernanceSprint3:
        'mutation { importSyntheticGovernanceSprint3(input: { metroCode: "NMA" }) { methodologiesImported resultsImported } }',
      indigentAssessmentSummary:
        '{ indigentAssessmentSummary { totalIncomeDeclarations totalEligibilityAssessments unavailableVerificationCount } }',
      indigentIncomeDeclarations: '{ indigentIncomeDeclarations(limit: 5) { id declarationRef sourceType } }',
      indigentSocioeconomicAssessments:
        '{ indigentSocioeconomicAssessments(limit: 5) { id assessmentRef vulnerabilityBand } }',
      indigentEligibilityAssessments:
        '{ indigentEligibilityAssessments(limit: 5) { id assessmentRef recommendedOutcome } }',
      indigentVerificationRequests:
        '{ indigentVerificationRequests(limit: 5) { id requestRef providerType status } }',
      indigentFieldVerifications: '{ indigentFieldVerifications(limit: 5) { id visitRef status } }',
      recordIncomeDeclaration:
        'mutation { recordIncomeDeclaration(input: { applicationId: "019b1000-0000-7000-8000-000000000099", declarationRef: "INC-UNAUTH", sourceType: undeclared }) { id } }',
      verifyApplicationDocument:
        'mutation { verifyApplicationDocument(input: { incomeDeclarationId: "019b1000-0000-7000-8000-000000000099", documentVerificationStatus: verified }) { id } }',
      runSocioeconomicAssessment:
        'mutation { runSocioeconomicAssessment(input: { applicationId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      runEligibilityAssessment:
        'mutation { runEligibilityAssessment(input: { applicationId: "019b1000-0000-7000-8000-000000000099" }) { id } }',
      reviewEligibilityAssessment:
        'mutation { reviewEligibilityAssessment(input: { assessmentId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, reviewNote: "Unauth review check" }) { id } }',
      requestExternalVerification:
        'mutation { requestExternalVerification(input: { applicationId: "019b1000-0000-7000-8000-000000000099", requestRef: "VER-UNAUTH", providerType: identity_simulated, authorisationBasis: "Unauth consent" }) { id } }',
      scheduleFieldVerification:
        'mutation { scheduleFieldVerification(input: { applicationId: "019b1000-0000-7000-8000-000000000099", visitRef: "FV-UNAUTH", assignedOfficer: "officer-1", scheduledDate: "2026-11-25" }) { id } }',
      completeFieldVerification:
        'mutation { completeFieldVerification(input: { fieldVerificationId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: completed_confirmed }) { id } }',
      importSyntheticIndigentSprint8:
        'mutation { importSyntheticIndigentSprint8(input: { metroCode: "NMA" }) { incomeDeclarationsImported eligibilityAssessmentsComputed } }',
      indigentLifecycleSummary:
        '{ indigentLifecycleSummary { totalBeneficiaries totalRegistrations openAppeals } }',
      indigentBeneficiaries:
        '{ indigentBeneficiaries(first: 5, includeUnmasked: false) { edges { node { id beneficiaryRef } } } }',
      indigentRegistrations:
        '{ indigentRegistrations(first: 5) { edges { node { id registrationRef status } } } }',
      indigentRenewalApplications: '{ indigentRenewalApplications { id renewalRef status } }',
      indigentReassessments: '{ indigentReassessments { id reassessmentRef status } }',
      indigentAppeals: '{ indigentAppeals { id appealRef status } }',
      decideIndigentApplication:
        'mutation { decideIndigentApplication(input: { applicationId: "019b1000-0000-7000-8000-000000000099", outcome: approved, decisionNote: "Unauth decision check" }) { applicationId } }',
      updateIndigentRegistrationStatus:
        'mutation { updateIndigentRegistrationStatus(input: { registrationId: "019b1000-0000-7000-8000-000000000099", targetStatus: suspended, reason: "Unauth status check" }) { id } }',
      submitIndigentRenewal:
        'mutation { submitIndigentRenewal(input: { registrationId: "019b1000-0000-7000-8000-000000000099", renewalRef: "REN-UNAUTH", channel: walk_in }) { id } }',
      decideIndigentRenewal:
        'mutation { decideIndigentRenewal(input: { renewalApplicationId: "019b1000-0000-7000-8000-000000000099", outcome: approved, decisionReason: "Unauth renewal decision" }) { id } }',
      createIndigentReassessment:
        'mutation { createIndigentReassessment(input: { registrationId: "019b1000-0000-7000-8000-000000000099", reassessmentRef: "REASS-UNAUTH", triggerType: scheduled_annual, triggerReason: "Unauth reassessment check" }) { id } }',
      verifyIndigentReassessment:
        'mutation { verifyIndigentReassessment(input: { reassessmentId: "019b1000-0000-7000-8000-000000000099", outcomeStatus: completed_retained, verificationNote: "Unauth verify check" }) { id } }',
      lodgeIndigentAppeal:
        'mutation { lodgeIndigentAppeal(input: { applicationId: "019b1000-0000-7000-8000-000000000099", appealRef: "APL-UNAUTH", appealGrounds: "Unauth appeal grounds for testing." }) { id } }',
      decideIndigentAppeal:
        'mutation { decideIndigentAppeal(input: { appealId: "019b1000-0000-7000-8000-000000000099", decisionRef: "APLDEC-UNAUTH", outcome: upheld, decisionRationale: "Unauth appeal decision check." }) { id } }',
      importSyntheticIndigentSprint9:
        'mutation { importSyntheticIndigentSprint9(input: { metroCode: "NMA" }) { beneficiariesImported registrationsImported } }',
      evidencePortfolios:
        '{ evidencePortfolios(first: 5) { edges { node { id portfolioRef completenessStatus } } } }',
      evidencePortfolio:
        '{ evidencePortfolio(id: "019b1000-0000-7000-8000-000000000099") { id portfolioRef } }',
      evidenceVerificationResults:
        '{ evidenceVerificationResults(first: 5) { edges { node { id verificationRef verificationStatus } } } }',
      governanceReportSnapshots:
        '{ governanceReportSnapshots(first: 5) { edges { node { id snapshotCode approvalStatus } } } }',
      governanceReportSnapshot:
        '{ governanceReportSnapshot(id: "019b1000-0000-7000-8000-000000000099") { id snapshotCode } }',
      createEvidencePortfolio:
        'mutation { createEvidencePortfolio(input: { portfolioRef: "POE-UNAUTH", indicatorResultId: "019b1000-0000-7000-8000-000000000099", title: "Unauth Portfolio", requiredCategories: [document] }) { id } }',
      registerEvidence:
        'mutation { registerEvidence(input: { portfolioId: "019b1000-0000-7000-8000-000000000099", itemRef: "EV-UNAUTH", category: document, title: "Unauth Item", sourceSystemCode: "M360", sourceRecordRef: "REC-1", reportingPeriodCode: "Q1", checksumSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }) { id } }',
      addEvidenceReference:
        'mutation { addEvidenceReference(input: { evidenceItemId: "019b1000-0000-7000-8000-000000000099", targetEntityType: document, targetEntityId: "doc-1", sourceSystemCode: "M360", sourceRecordRef: "REC-1", reportingPeriodCode: "Q1" }) { id } }',
      verifyEvidence:
        'mutation { verifyEvidence(input: { evidenceItemId: "019b1000-0000-7000-8000-000000000099", verificationStatus: adequate, verificationComment: "Unauth verification comment." }) { id } }',
      reconcilePerformanceEvidence:
        'mutation { reconcilePerformanceEvidence(input: { portfolioId: "019b1000-0000-7000-8000-000000000099", reviewerNotes: "Unauth reconciliation review note." }) { exceptionOutcome } }',
      captureGovernanceReportSnapshot:
        'mutation { captureGovernanceReportSnapshot(input: { snapshotCode: "SNAP-UNAUTH", snapshotType: sdbip_quarterly, title: "Unauth Snapshot", performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", reportingPeriodCode: "Q1", financialYearEnd: 2027 }) { id } }',
      approveGovernanceReportSnapshot:
        'mutation { approveGovernanceReportSnapshot(input: { snapshotId: "019b1000-0000-7000-8000-000000000099", approvalNotes: "Unauth approval note." }) { id } }',
      importSyntheticGovernanceSprint4:
        'mutation { importSyntheticGovernanceSprint4(input: { metroCode: "NMA" }) { portfoliosImported verificationsRecorded } }',
    };
    for (const op of protectedOps) {
      const body = await gql(samples[op]!);
      expect(body.errors?.[0]?.extensions.code).toBe('UNAUTHENTICATED');
    }
  });

  it('enforces the full YAML authorisation matrix (role × operation) via PoliciesGuard (E3-3)', async () => {
    let seq = 0;
    const buildQuery = (op: string): string => {
      seq += 1;
      switch (op) {
        case 'me':
          return '{ me { subject } }';
        case 'tenant':
          return '{ tenant { slug } }';
        case 'orgUnits':
          return '{ orgUnits(first: 5) { edges { node { id } } } }';
        case 'orgUnit':
          return '{ orgUnit(id: "019b1000-0000-7000-8000-000000000001") { id } }';
        case 'createOrgUnit':
          return `mutation { createOrgUnit(input: { code: "MTX-${seq}", name: "Matrix ${seq}", kind: department }) { id } }`;
        case 'auditEvents':
          return '{ auditEvents(first: 5) { edges { node { id } } } }';
        case 'verifyAuditChain':
          return '{ verifyAuditChain { valid checkedCount } }';
        case 'deadLetterJobs':
          return '{ deadLetterJobs(queue: domain_events, first: 5) { edges { node { id } } } }';
        case 'replayDeadLetterJob':
          return 'mutation { replayDeadLetterJob(input: { queue: domain_events, jobId: "missing-job-id" }) { replayed } }';
        case 'configurationSchemas':
          return '{ configurationSchemas(first: 5) { edges { node { schemaRef } } } }';
        case 'configurationItems':
          return '{ configurationItems(first: 5) { edges { node { id } } } }';
        case 'configurationVersion':
          return '{ configurationVersion(id: "019b1000-0000-7000-8000-000000000001") { id } }';
        case 'resolveConfiguration':
          return '{ resolveConfiguration(domain: "profile", key: "profile.main", asOf: "2026-08-01") { configVersionId } }';
        case 'dryRunConfigurationVersion':
          return '{ dryRunConfigurationVersion(id: "019b1000-0000-7000-8000-000000000001") { valid } }';
        case 'exportConfigurationPack':
          return '{ exportConfigurationPack { packId itemCount } }';
        case 'createConfigVersion':
          return `mutation { createConfigVersion(input: { domain: "retention", key: "retention.mtx_${seq}", schemaRef: "m360.config.retention.v1", effectiveFrom: "2026-07-01", body: { auditDays: 365, bronzeDays: 90, silverDays: 180, evidenceDays: 365, archiveAction: "retain" } }) { id } }`;
        case 'submitConfigVersion':
          return 'mutation { submitConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1 }) { id } }';
        case 'decideConfigVersion':
          return 'mutation { decideConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1, decision: approved, reason: "matrix check" }) { id } }';
        case 'retireConfigVersion':
          return 'mutation { retireConfigVersion(input: { id: "019b1000-0000-7000-8000-000000000001", expectedRowVersion: 1, reason: "matrix check" }) { id } }';
        case 'importConfigPack':
          return 'mutation { importConfigPack(input: { yaml: "packVersion: 1\\npackId: mtx\\ntitle: Matrix\\ngeneratedAt: 2026-01-01\\nitems: []" }) { packId } }';
        case 'geoAreas':
          return '{ geoAreas(first: 5) { edges { node { id } } } }';
        case 'geoArea':
          return '{ geoArea(id: "019b1000-0000-7000-8000-000000000001") { id } }';
        case 'geoAreasAt':
          return '{ geoAreasAt(location: { latitude: -33.92, longitude: 25.55 }) { edges { node { id } } } }';
        case 'createGeoArea':
          return `mutation { createGeoArea(input: { kind: ward, code: "MTX-W-${seq}", name: "Matrix Ward ${seq}" }) { id } }`;
        case 'updateGeoArea':
          return 'mutation { updateGeoArea(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "Matrix Ward" }) { id } }';
        case 'retireGeoArea':
          return 'mutation { retireGeoArea(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }';
        case 'updateOrgUnit':
          return 'mutation { updateOrgUnit(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "Matrix Unit" }) { id } }';
        case 'retireOrgUnit':
          return 'mutation { retireOrgUnit(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }';
        case 'orgUnitMembers':
          return '{ orgUnitMembers(orgUnitId: "019b1000-0000-7000-8000-000000000099", first: 5) { edges { node { id } } } }';
        case 'addOrgUnitMember':
          return 'mutation { addOrgUnitMember(input: { orgUnitId: "019b1000-0000-7000-8000-000000000099", userId: "019b1000-0000-7000-8000-000000000098", membershipRole: member }) { id } }';
        case 'removeOrgUnitMember':
          return 'mutation { removeOrgUnitMember(input: { orgUnitId: "019b1000-0000-7000-8000-000000000099", userId: "019b1000-0000-7000-8000-000000000098" }) }';
        case 'permissions':
          return '{ permissions(first: 5) { edges { node { code } } } }';
        case 'roles':
          return '{ roles(first: 5) { edges { node { code } } } }';
        case 'createRole':
          return `mutation { createRole(input: { code: "mtx_role_${seq}", name: "Matrix Role ${seq}", permissions: ["org_unit:read"] }) { id } }`;
        case 'updateRole':
          return 'mutation { updateRole(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "Matrix Role" }) { id } }';
        case 'deleteRole':
          return 'mutation { deleteRole(id: "019b1000-0000-7000-8000-000000000099") }';
        case 'tenantUsers':
          return '{ tenantUsers(first: 5) { edges { node { id } } } }';
        case 'tenantUser':
          return '{ tenantUser(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'createTenantUser':
          return `mutation { createTenantUser(input: { oidcSubject: "mtx-sub-${seq}", displayName: "Matrix User ${seq}" }) { id } }`;
        case 'updateTenantUser':
          return 'mutation { updateTenantUser(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, displayName: "Matrix User" }) { id } }';
        case 'assignUserRole':
          return 'mutation { assignUserRole(input: { userId: "019b1000-0000-7000-8000-000000000099", roleCode: "analyst" }) { id } }';
        case 'revokeUserRole':
          return 'mutation { revokeUserRole(assignmentId: "019b1000-0000-7000-8000-000000000099") }';
        case 'setRoleAssignmentScopes':
          return 'mutation { setRoleAssignmentScopes(input: { assignmentId: "019b1000-0000-7000-8000-000000000099", scopes: [] }) { id } }';
        case 'unmaskUserIdentifier':
          return 'mutation { unmaskUserIdentifier(input: { userId: "019b1000-0000-7000-8000-000000000099", reason: "matrix verification check" }) { userId } }';
        case 'platformModules':
          return '{ platformModules { edges { node { code } } } }';
        case 'platformTenants':
          return '{ platformTenants(first: 5) { edges { node { id } } } }';
        case 'platformTenant':
          return '{ platformTenant(id: "019b1000-0000-7000-8000-000000000001") { id } }';
        case 'createPlatformTenant':
          return `mutation { createPlatformTenant(input: { demarcationCode: "ZZZ999", slug: "mtx-tenant-${seq}", connectionSecretRef: "TENANT_POOL_DATABASE_URL" }) { id } }`;
        case 'updatePlatformTenantStatus':
          return 'mutation { updatePlatformTenantStatus(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: suspended }) { id } }';
        case 'grantTenantModuleEntitlement':
          return 'mutation { grantTenantModuleEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", moduleCode: "connect", licenceRef: "LIC-MTX" }) { id } }';
        case 'revokeTenantModuleEntitlement':
          return 'mutation { revokeTenantModuleEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", entitlementId: "019b1000-0000-7000-8000-000000000098" }) { id } }';
        case 'addTenantDomain':
          return 'mutation { addTenantDomain(input: { tenantId: "019b1000-0000-7000-8000-000000000099", hostname: "mtx.demo.local" }) { id } }';
        case 'removeTenantDomain':
          return 'mutation { removeTenantDomain(input: { tenantId: "019b1000-0000-7000-8000-000000000099", domainId: "019b1000-0000-7000-8000-000000000097" }) { id } }';
        case 'updateTenantModuleLicenceStatus':
          return 'mutation { updateTenantModuleLicenceStatus(input: { tenantId: "019b1000-0000-7000-8000-000000000099", entitlementId: "019b1000-0000-7000-8000-000000000098", expectedVersion: 1, status: suspended }) { id } }';
        case 'setTenantFeatureEntitlement':
          return 'mutation { setTenantFeatureEntitlement(input: { tenantId: "019b1000-0000-7000-8000-000000000099", featureCode: "research.finance_benchmarks", enabled: true }) { id } }';
        case 'securityEvents':
          return '{ securityEvents(first: 5) { edges { node { id } } } }';
        case 'notifications':
          return '{ notifications(first: 5) { edges { node { id } } } }';
        case 'unreadNotificationCount':
          return '{ unreadNotificationCount }';
        case 'notificationPreferences':
          return '{ notificationPreferences { id category } }';
        case 'sendNotification':
          return `mutation { sendNotification(input: { recipientSubject: "mtx-u-${seq}", channel: in_app, category: "ops", title: "Hi ${seq}", body: "Body ${seq}" }) { id } }`;
        case 'markNotificationRead':
          return 'mutation { markNotificationRead(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'markAllNotificationsRead':
          return 'mutation { markAllNotificationsRead }';
        case 'updateNotificationPreference':
          return 'mutation { updateNotificationPreference(input: { category: "ops", inAppEnabled: true, emailEnabled: false }) { id } }';
        case 'documents':
          return '{ documents(first: 5) { edges { node { id } } } }';
        case 'document':
          return '{ document(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'deleteDocument':
          return 'mutation { deleteDocument(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }';
        case 'jobExecutions':
          return '{ jobExecutions(first: 5) { edges { node { id } } } }';
        case 'researchMunicipalities':
          return '{ researchMunicipalities(first: 5) { edges { node { demarcationCode peerGroupCode } } } }';
        case 'researchMunicipalityProfile':
          return '{ researchMunicipalityProfile(demarcationCode: "JHB") { municipality { demarcationCode } periodicDataNotice } }';
        case 'researchIndicatorDefinitions':
          return '{ researchIndicatorDefinitions(first: 5) { edges { node { code origin } } } }';
        case 'researchIndicators':
          return '{ researchIndicators(first: 5, filter: { demarcationCodes: ["JHB"], financialYears: [2023] }) { edges { node { id indicatorCode } } } }';
        case 'researchBudgetVsActual':
          return '{ researchBudgetVsActual(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode attributionNotice } }';
        case 'researchAgedDebtors':
          return '{ researchAgedDebtors(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode totalAmount } }';
        case 'researchAgedCreditors':
          return '{ researchAgedCreditors(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode totalAmount } }';
        case 'researchTrends':
          return '{ researchTrends(demarcationCode: "JHB", fromYear: 2022, toYear: 2023) { demarcationCode v1v2BoundaryNotice } }';
        case 'researchDataQualityReport':
          return '{ researchDataQualityReport(first: 5) { edges { node { id checkCode } } } }';
        case 'researchPipelineStatus':
          return '{ researchPipelineStatus { name schemaVersion } }';
        case 'triggerPublicMfaSync':
          return 'mutation { triggerPublicMfaSync(input: { cube: "repmaint_v2", financialYearEnd: 2023, demarcationCode: "JHB" }) { jobId queue } }';
        case 'requestResearchExport':
          return 'mutation { requestResearchExport(input: { format: csv, dataset: "research_indicators", filter: { financialYears: [2023] } }) { id status } }';
        case 'researchExports':
          return '{ researchExports(first: 5) { edges { node { id status } } } }';
        case 'researchDataSources':
          return '{ researchDataSources(first: 5) { edges { node { code name } } } }';
        case 'researchDataSource':
          return '{ researchDataSource(code: "nt_municipal_finance_api") { code enabled } }';
        case 'registerDataSource':
          return `mutation { registerDataSource(input: { code: "mtx_src_${seq}", name: "Matrix Source ${seq}", publishingOrganisation: "National Treasury", category: public_finance, baseUrl: "https://example.gov.za/api", allowedHosts: ["example.gov.za"], dataFormat: "JSON", integrationType: rest_api, publicationFrequency: "Annual", ownershipClass: public_attributed, usageTerms: "Public attribution terms for matrix test." }) { id code } }`;
        case 'updateDataSource':
          return 'mutation { updateDataSource(input: { id: "019b1000-0000-7000-8000-000000000099", enabled: false }) { id } }';
        case 'researchDatasets':
          return '{ researchDatasets(first: 5) { edges { node { code } } } }';
        case 'researchDatasetVersions':
          return '{ researchDatasetVersions(datasetId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'syncDataSourceMetadata':
          return 'mutation { syncDataSourceMetadata(input: { dataSourceCode: "nt_municipal_finance_api" }) { jobId queue } }';
        case 'startResearchImport':
          return 'mutation { startResearchImport(input: { dataSourceCode: "nt_municipal_finance_api", datasetCode: "repmaint_v2", demarcationCodes: ["JHB"], financialYears: [2023] }) { id status } }';
        case 'cancelResearchImportJob':
          return 'mutation { cancelResearchImportJob(jobId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'retryResearchImportJob':
          return 'mutation { retryResearchImportJob(jobId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'researchImportJobs':
          return '{ researchImportJobs(first: 5) { edges { node { id status } } } }';
        case 'researchRejectedRecords':
          return '{ researchRejectedRecords(first: 5) { edges { node { id reasonCode status } } } }';
        case 'researchFinancialPeriods':
          return '{ researchFinancialPeriods(financialYearEnd: 2023, first: 5) { id periodLabel } }';
        case 'researchFinancialSummary':
          return '{ researchFinancialSummary(demarcationCode: "JHB", financialYearEnd: 2023) { periodLabel actualBasis operatingRevenueActual } }';
        case 'researchIngestionMetrics':
          return '{ researchIngestionMetrics { totalSources totalSilverRows openRejectedRecords } }';
        case 'triggerIncrementalSync':
          return 'mutation { triggerIncrementalSync(input: { dataSourceCode: "nt_municipal_finance_api" }) { jobId queue } }';
        case 'triageRejectedRecord':
          return 'mutation { triageRejectedRecord(input: { id: "019b1000-0000-7000-8000-000000000099", status: dismissed, triageNotes: "Matrix test" }) { id status } }';
        case 'updateDataSourceSchedule':
          return 'mutation { updateDataSourceSchedule(input: { id: "019b1000-0000-7000-8000-000000000099", syncScheduleCron: "0 2 * * *", autoIncrementalSync: false }) { id } }';
        case 'researchNationalOverview':
          return '{ researchNationalOverview(financialYearEnd: 2023) { financialYearEnd activeMetrosCount metrosWithFinancialData } }';
        case 'researchRevenueExpenditureAnalysis':
          return '{ researchRevenueExpenditureAnalysis(demarcationCode: "JHB", financialYearEnd: 2023, flowClass: revenue) { demarcationCode actualBasis totalActual } }';
        case 'researchInfrastructureIntelligence':
          return '{ researchInfrastructureIntelligence(demarcationCode: "JHB", financialYearEnd: 2023) { demarcationCode capitalTotalActual renewalAndUpgradingSharePct } }';
        case 'refreshResearchViews':
          return 'mutation { refreshResearchViews(concurrently: true) { jobId queue jobName } }';
        case 'researchBenchmarks':
          return '{ researchBenchmarks(metricCode: "finance.operating_revenue", financialYearEnd: 2023, peerGroupCode: "A", metricBasis: per_capita) { distribution { sampleSize medianValue } } }';
        case 'researchMunicipalityMapPoints':
          return '{ researchMunicipalityMapPoints(financialYearEnd: 2023) { demarcationCode centroidLat centroidLng } }';
        case 'researchProcurementProcesses':
          return '{ researchProcurementProcesses(first: 5) { edges { node { id ocid status } } } }';
        case 'researchProcurementProcess':
          return '{ researchProcurementProcess(ocid: "ocds-9t57fa-missing") { id ocid } }';
        case 'researchSuppliers':
          return '{ researchSuppliers(first: 5) { edges { node { id legalName } } } }';
        case 'researchSupplierProfile':
          return '{ researchSupplierProfile(id: "019b1000-0000-7000-8000-000000000099") { supplier { id } } }';
        case 'triggerOcdsProcurementSync':
          return 'mutation { triggerOcdsProcurementSync(input: { dateFrom: "2026-11-01", dateTo: "2026-12-01" }) { jobId queue } }';
        case 'triggerBenchmarkComputation':
          return 'mutation { triggerBenchmarkComputation { jobId queue } }';
        case 'researchDocuments':
          return '{ researchDocuments(first: 5) { edges { node { id title verificationStatus } } } }';
        case 'registerResearchDocument':
          return `mutation { registerResearchDocument(input: { title: "Matrix Doc ${seq}", publisher: "National Treasury", documentCategory: idp, sourceUrl: "https://example.gov.za/doc-${seq}.pdf", isSynthetic: true }) { id title } }`;
        case 'verifyResearchDocument':
          return 'mutation { verifyResearchDocument(input: { documentId: "019b1000-0000-7000-8000-000000000099", status: verified }) { id } }';
        case 'researchFindings':
          return '{ researchFindings(first: 5) { edges { node { id title domain } } } }';
        case 'createResearchFinding':
          return `mutation { createResearchFinding(input: { demarcationCode: "JHB", title: "Matrix Indicator ${seq}", summary: "Synthetic analytical indicator for authorisation matrix check.", domain: financial_health, isSynthetic: true }) { id title } }`;
        case 'addResearchEvidence':
          return 'mutation { addResearchEvidence(input: { findingId: "019b1000-0000-7000-8000-000000000099", sourceType: research_document, sourceTitle: "Matrix IDP", sourceUrl: "https://example.gov.za/idp.pdf", pageNumber: 1 }) { id } }';
        case 'verifyResearchEvidence':
          return 'mutation { verifyResearchEvidence(input: { evidenceId: "019b1000-0000-7000-8000-000000000099", status: verified }) { id } }';
        case 'researchTechnologyLandscape':
          return '{ researchTechnologyLandscape(first: 5) { edges { node { id demarcationCode verificationStatus } } } }';
        case 'upsertTechnologySystem':
          return `mutation { upsertTechnologySystem(input: { code: "mtx_sys_${seq}", productName: "Matrix Sys ${seq}", vendorName: "Vendor", category: erp, businessDomain: "Finance", isSynthetic: true }) { id code } }`;
        case 'upsertMunicipalTechInvestment':
          return 'mutation { upsertMunicipalTechInvestment(input: { demarcationCode: "JHB", technologySystemId: "019b1000-0000-7000-8000-000000000099", businessDomain: "Finance", isSynthetic: true }) { id } }';
        case 'businessOpportunities':
          return '{ businessOpportunities(first: 5) { edges { node { id code stage } } } }';
        case 'createBusinessOpportunity':
          return `mutation { createBusinessOpportunity(input: { code: "MTX-OPP-${seq}", demarcationCode: "JHB", title: "Matrix Opportunity ${seq}", operationalProblem: "Synthetic operational challenge for matrix test.", proposedIntervention: "Synthetic M360 Research deployment proposal.", targetProductCode: "research", isSynthetic: true }) { id code } }`;
        case 'updateBusinessOpportunity':
          return 'mutation { updateBusinessOpportunity(input: { opportunityId: "019b1000-0000-7000-8000-000000000099", stage: researching }) { id } }';
        case 'recordOpportunityAssessment':
          return 'mutation { recordOpportunityAssessment(input: { opportunityId: "019b1000-0000-7000-8000-000000000099", commercialScoreNote: "Matrix commercial score.", riskSummary: "Matrix risk summary.", goNoGoRecommendation: hold, recommendedNextSteps: "Matrix next steps." }) { id } }';
        case 'sourceSystems':
          return '{ sourceSystems(first: 5) { edges { node { id code } } } }';
        case 'sourceSystem':
          return '{ sourceSystem(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'registerSourceSystem':
          return `mutation { registerSourceSystem(input: { code: "mtx-ss-${seq}", name: "Matrix System ${seq}", category: crm, vendor: "Synthetic", authoritativeDomains: ["service_requests"], integrationMethods: ["rest_api"] }) { id code } }`;
        case 'updateSourceSystem':
          return 'mutation { updateSourceSystem(input: { id: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "Updated" }) { id } }';
        case 'connectors':
          return '{ connectors(first: 5) { edges { node { id code } } } }';
        case 'connector':
          return '{ connector(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'registerConnector':
          return `mutation { registerConnector(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "mtx-conn-${seq}", name: "Matrix Conn ${seq}", connectorType: csv_file, targetEntity: "service_request", configJson: { delimiter: "," } }) { id } }`;
        case 'updateConnectorConfiguration':
          return 'mutation { updateConnectorConfiguration(input: { connectorId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, name: "Updated" }) { id } }';
        case 'testConnector':
          return 'mutation { testConnector(connectorId: "019b1000-0000-7000-8000-000000000099") { connected status } }';
        case 'startSynchronization':
          return 'mutation { startSynchronization(input: { connectorId: "019b1000-0000-7000-8000-000000000099" }) { id status } }';
        case 'pauseSynchronization':
          return 'mutation { pauseSynchronization(connectorId: "019b1000-0000-7000-8000-000000000099") { id status } }';
        case 'resumeSynchronization':
          return 'mutation { resumeSynchronization(connectorId: "019b1000-0000-7000-8000-000000000099") { id status } }';
        case 'retrySynchronization':
          return 'mutation { retrySynchronization(executionId: "019b1000-0000-7000-8000-000000000099") { id status } }';
        case 'integrationHealth':
          return '{ integrationHealth { totalSourceSystems totalConnectors healthyConnectors } }';
        case 'syncExecutions':
          return '{ syncExecutions(first: 5) { edges { node { id status } } } }';
        case 'integrationEvents':
          return '{ integrationEvents(first: 5) { edges { node { id externalDeliveryId } } } }';
        case 'sourceSchemas':
          return '{ sourceSchemas(first: 5) { edges { node { id code } } } }';
        case 'createSourceSchema':
          return `mutation { createSourceSchema(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "mtx-sch-${seq}", entityName: "service_request", fieldsJson: [{ name: "id", dataType: "string", required: true, nullable: false, hasDefault: false }] }) { id } }`;
        case 'createSchemaVersion':
          return 'mutation { createSchemaVersion(input: { sourceSchemaId: "019b1000-0000-7000-8000-000000000099", fieldsJson: [{ name: "id", dataType: "string", required: true, nullable: false, hasDefault: false }] }) { id } }';
        case 'activateSchemaVersion':
          return 'mutation { activateSchemaVersion(input: { schemaVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'mappingDefinitions':
          return '{ mappingDefinitions(first: 5) { edges { node { id code } } } }';
        case 'mappingPreview':
          return '{ mappingPreview(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099", sampleRecords: [{ ticket_no: "T-1" }] }) { configValid totalRecords } }';
        case 'createMappingDefinition':
          return `mutation { createMappingDefinition(input: { sourceSystemId: "019b1000-0000-7000-8000-000000000099", code: "mtx-map-${seq}", name: "Mtx Map ${seq}", targetEntity: service_request, configJson: { targetEntity: "service_request", fields: [{ sourcePath: "id", targetField: "externalReference", targetType: "string", required: true }] } }) { id } }`;
        case 'createMappingVersion':
          return 'mutation { createMappingVersion(input: { mappingDefinitionId: "019b1000-0000-7000-8000-000000000099", configJson: { targetEntity: "service_request", fields: [{ sourcePath: "id", targetField: "externalReference", targetType: "string", required: true }] } }) { id } }';
        case 'testMapping':
          return 'mutation { testMapping(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099", sampleRecords: [{ ticket_no: "T-1" }] }) { configValid } }';
        case 'activateMappingVersion':
          return 'mutation { activateMappingVersion(input: { mappingVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'canonicalServiceRequests':
          return '{ canonicalServiceRequests(first: 5) { edges { node { id externalReference } } } }';
        case 'canonicalWorkOrders':
          return '{ canonicalWorkOrders(first: 5) { edges { node { id externalWorkOrderRef } } } }';
        case 'canonicalAssetReferences':
          return '{ canonicalAssetReferences(first: 5) { edges { node { id externalAssetRef } } } }';
        case 'canonicalServiceEvents':
          return '{ canonicalServiceEvents(first: 5) { edges { node { id eventType } } } }';
        case 'validationRules':
          return '{ validationRules(first: 5) { edges { node { id code } } } }';
        case 'createValidationRule':
          return `mutation { createValidationRule(input: { code: "DQ-MTX-${seq}", name: "Matrix Rule ${seq}", targetEntity: service_request, dimension: completeness, definitionJson: { kind: "required_field", field: "externalReference" } }) { id } }`;
        case 'dataQualitySummary':
          return '{ dataQualitySummary { totalReports openRejectedRecords accuracyScore } }';
        case 'validationResults':
          return '{ validationResults(first: 5) { edges { node { id ruleCode } } } }';
        case 'rejectedRecords':
          return '{ rejectedRecords(first: 5) { edges { node { id status } } } }';
        case 'reprocessRejectedRecord':
          return 'mutation { reprocessRejectedRecord(input: { rejectedRecordId: "019b1000-0000-7000-8000-000000000099", correctedPayloadJson: { ticket_no: "T-1" } }) { succeeded } }';
        case 'dismissRejectedRecord':
          return 'mutation { dismissRejectedRecord(input: { rejectedRecordId: "019b1000-0000-7000-8000-000000000099", reason: "Matrix test dismissal reason" }) { id } }';
        case 'runBronzeToSilverTransform':
          return 'mutation { runBronzeToSilverTransform(input: { syncExecutionId: "019b1000-0000-7000-8000-000000000099" }) { queued } }';
        case 'reconciliationDefinitions':
          return '{ reconciliationDefinitions(first: 5) { edges { node { id code } } } }';
        case 'reconciliationRuns':
          return '{ reconciliationRuns(first: 5) { edges { node { id status } } } }';
        case 'reconciliationResults':
          return '{ reconciliationResults(first: 5) { edges { node { id classification } } } }';
        case 'matchingCandidates':
          return '{ matchingCandidates(first: 5) { edges { node { id status } } } }';
        case 'createReconciliationDefinition':
          return `mutation { createReconciliationDefinition(input: { code: "mtx-recon-${seq}", name: "Matrix Recon ${seq}", sourceSystemId: "019b1000-0000-7000-8000-000000000098", destinationSystemId: "019b1000-0000-7000-8000-000000000099", businessDomain: "service_delivery", sourceEntityType: service_request, destinationEntityType: work_order }) { id } }`;
        case 'runReconciliation':
          return 'mutation { runReconciliation(input: { reconciliationDefinitionId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'reviewMatchCandidate':
          return 'mutation { reviewMatchCandidate(input: { candidateId: "019b1000-0000-7000-8000-000000000099", decision: approved_match, reviewNote: "Matrix test review note" }) { id } }';
        case 'businessRules':
          return '{ businessRules(first: 5) { edges { node { id code } } } }';
        case 'ruleVersions':
          return '{ ruleVersions(businessRuleId: "019b1000-0000-7000-8000-000000000099", first: 5) { edges { node { id versionNumber } } } }';
        case 'ruleSimulationResults':
          return '{ ruleSimulationResults(first: 5) { edges { node { id totalFactsEvaluated } } } }';
        case 'createBusinessRule':
          return `mutation { createBusinessRule(input: { code: "MTX-R-${seq}", name: "Matrix Rule ${seq}", ruleConfigJson: { targetFactType: "reconciliation_result", conditions: { field: "classification", operator: "EQUALS", value: "unmatched" }, action: { type: "create_exception", category: "reconciliation_gap" } } }) { id } }`;
        case 'simulateBusinessRule':
          return 'mutation { simulateBusinessRule(input: { ruleVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'publishBusinessRule':
          return 'mutation { publishBusinessRule(input: { ruleVersionId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'deactivateBusinessRule':
          return 'mutation { deactivateBusinessRule(businessRuleId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'evaluateBusinessRules':
          return 'mutation { evaluateBusinessRules { queued } }';
        case 'exceptions':
          return '{ exceptions(first: 5) { edges { node { id exceptionRef } } } }';
        case 'exception':
          return '{ exception(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'exceptionHistory':
          return '{ exceptionHistory(exceptionId: "019b1000-0000-7000-8000-000000000099") { id toStatus } }';
        case 'exceptionSummary':
          return '{ exceptionSummary { totalCount openCount } }';
        case 'assignException':
          return 'mutation { assignException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", assignedTo: "investigator-1" }) { id } }';
        case 'reassignException':
          return 'mutation { reassignException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", assignedTo: "investigator-2" }) { id } }';
        case 'addInvestigationNote':
          return 'mutation { addInvestigationNote(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", note: "Matrix note check" }) { id } }';
        case 'resolveException':
          return 'mutation { resolveException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", resolutionReason: "Matrix resolved", correctiveAction: "Matrix corrective action" }) { id } }';
        case 'verifyException':
          return 'mutation { verifyException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", verificationNote: "Matrix verified note" }) { id } }';
        case 'reopenException':
          return 'mutation { reopenException(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", reason: "Matrix reopen reason" }) { id } }';
        case 'classifyFalsePositive':
          return 'mutation { classifyFalsePositive(input: { exceptionId: "019b1000-0000-7000-8000-000000000099", reason: "Matrix false positive reason" }) { id } }';
        case 'workflowDefinitions':
          return '{ workflowDefinitions(first: 5) { edges { node { id code } } } }';
        case 'workflowInstances':
          return '{ workflowInstances(first: 5) { edges { node { id currentStateCode } } } }';
        case 'createWorkflowDefinition':
          return `mutation { createWorkflowDefinition(input: { code: "mtx-wf-${seq}", name: "Matrix WF ${seq}", entityType: exception, configJson: { states: [{ stateCode: "open", displayName: "Open", isInitial: true, isTerminal: false }, { stateCode: "closed", displayName: "Closed", isInitial: false, isTerminal: true }], transitions: [{ actionCode: "close", displayName: "Close", fromStateCode: "open", toStateCode: "closed", requiredRoles: ["tenant_admin"] }] } }) { id } }`;
        case 'startWorkflowInstance':
          return 'mutation { startWorkflowInstance(input: { workflowDefinitionId: "019b1000-0000-7000-8000-000000000099", entityType: exception, entityId: "019b1000-0000-7000-8000-000000000098", entityRef: "EXC-MTX" }) { id } }';
        case 'executeWorkflowTransition':
          return 'mutation { executeWorkflowTransition(input: { workflowInstanceId: "019b1000-0000-7000-8000-000000000099", actionCode: "assign", expectedVersion: 1 }) { id } }';
        case 'slaPolicies':
          return '{ slaPolicies(first: 5) { edges { node { id code } } } }';
        case 'slaClocks':
          return '{ slaClocks(first: 5) { edges { node { id status } } } }';
        case 'slaBreaches':
          return '{ slaBreaches(first: 5) { edges { node { id status } } } }';
        case 'escalationHistory':
          return '{ escalationHistory(first: 5) { edges { node { id level } } } }';
        case 'configureSLAPolicy':
          return `mutation { configureSLAPolicy(input: { code: "SLA-MTX-${seq}", name: "Matrix SLA ${seq}", category: exception_resolution, configJson: { clockMode: "business_hours", calendar: {}, targets: [{ severityOrPriority: "high", responseTargetMinutes: 60, resolutionTargetMinutes: 240 }] } }) { id } }`;
        case 'pauseSlaClock':
          return 'mutation { pauseSlaClock(input: { slaClockId: "019b1000-0000-7000-8000-000000000099", reason: "Paused in matrix" }) { id } }';
        case 'resumeSlaClock':
          return 'mutation { resumeSlaClock(input: { slaClockId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'configureEscalationPolicy':
          return `mutation { configureEscalationPolicy(input: { code: "ESC-MTX-${seq}", name: "Matrix Esc ${seq}", slaCategory: exception_resolution, configJson: { levels: [{ level: 1, name: "L1", triggerOn: "breached", targetRole: "tenant_admin", targetGroup: "OPS", channels: ["in_app"] }] } }) { id } }`;
        case 'runSlaMonitoringPass':
          return 'mutation { runSlaMonitoringPass { queued } }';
        case 'acknowledgeEscalation':
          return 'mutation { acknowledgeEscalation(input: { escalationId: "019b1000-0000-7000-8000-000000000099", note: "Ack in matrix" }) { id } }';
        case 'integrationControlTower':
          return '{ integrationControlTower { registeredSourceSystems activeConnectors openExceptions } }';
        case 'connectReports':
          return '{ connectReports(first: 5) { edges { node { id dataset status } } } }';
        case 'requestConnectReport':
          return 'mutation { requestConnectReport(input: { dataset: connect_control_tower_executive, format: csv }) { id status } }';
        case 'revenueOverview':
          return '{ revenueOverview { totalAccounts totalProperties totalMeters totalTariffs } }';
        case 'revenueCustomerAccounts':
          return '{ revenueCustomerAccounts(first: 5) { edges { node { id accountNumber accountHolderDisplay } } } }';
        case 'revenueCustomerAccount':
          return '{ revenueCustomerAccount(id: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'upsertRevenueCustomerAccount':
          return `mutation { upsertRevenueCustomerAccount(input: { accountNumber: "MTX-ACC-${seq}", accountHolderName: "SYNTH MATRIX HOLDER ${seq}", accountHolderType: residential, effectiveFrom: "2026-07-01", isSynthetic: true }) { id } }`;
        case 'revenueProperties':
          return '{ revenueProperties(first: 5) { edges { node { id propertyKey } } } }';
        case 'upsertRevenueProperty':
          return `mutation { upsertRevenueProperty(input: { propertyKey: "MTX-PROP-${seq}", erfNumber: "ERF-${seq}", propertyCategory: residential, effectiveFrom: "2026-07-01", isSynthetic: true }) { id } }`;
        case 'revenueMeters':
          return '{ revenueMeters(first: 5) { edges { node { id meterNumber } } } }';
        case 'upsertRevenueMeter':
          return `mutation { upsertRevenueMeter(input: { meterNumber: "MTX-MTR-${seq}", serviceType: water, meterKind: conventional, unitOfMeasure: "kL", isSynthetic: true }) { id } }`;
        case 'revenueTariffs':
          return '{ revenueTariffs { id code } }';
        case 'createRevenueTariff':
          return `mutation { createRevenueTariff(input: { code: "MTX-TRF-${seq}", name: "Matrix Tariff ${seq}", serviceType: water, customerCategory: residential, unitOfMeasure: "kL", effectiveFrom: "2026-07-01", isSynthetic: true, components: [{ sortOrder: 1, componentKind: flat_unit, label: "Flat Rate", rateZar: "25.000000", unitOfMeasure: "kL" }] }) { id } }`;
        case 'calculateRevenueTariffQuote':
          return '{ calculateRevenueTariffQuote(input: { tariffId: "019b1000-0000-7000-8000-000000000099", asOfDate: "2026-07-15", consumptionUnits: "15.0" }) { totalInclVatZar } }';
        case 'importSyntheticRevenueBaseline':
          return 'mutation { importSyntheticRevenueBaseline(input: { accountCount: 4, includeInvalidSamples: false }) { accountsImported } }';
        case 'revenueBillingPeriods':
          return '{ revenueBillingPeriods { id periodCode billingRecordCount } }';
        case 'revenueMeterReadings':
          return '{ revenueMeterReadings(first: 5) { edges { node { id meterNumber } } } }';
        case 'revenueConsumptionRecords':
          return '{ revenueConsumptionRecords(first: 5) { edges { node { id consumptionUnits } } } }';
        case 'revenueBillingRecords':
          return '{ revenueBillingRecords(first: 5) { edges { node { id billingRef billedAmountInclVatZar } } } }';
        case 'revenuePayments':
          return '{ revenuePayments(first: 5) { edges { node { id paymentRef amountZar } } } }';
        case 'revenueVendingTransactions':
          return '{ revenueVendingTransactions(first: 5) { edges { node { id tokenRef unitsVended } } } }';
        case 'revenueReconciliationSummary':
          return '{ revenueReconciliationSummary(periodCode: "2026-07") { periodCode totalFindings } }';
        case 'importSyntheticRevenueTransactions':
          return 'mutation { importSyntheticRevenueTransactions { billingPeriodsImported } }';
        case 'triggerRevenueReconciliation':
          return 'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-07" }) { outboxEventId periodCode } }';
        case 'revenueControlTower':
          return '{ revenueControlTower { periodCode netDeduplicatedExposureZar actualRecoveredAmountZar } }';
        case 'revenueAssessments':
          return '{ revenueAssessments(first: 5) { edges { node { id assessmentRef } } } }';
        case 'revenueExposures':
          return '{ revenueExposures(first: 5) { edges { node { id stage deduplicatedExposureZar } } } }';
        case 'revenueRecoveries':
          return '{ revenueRecoveries(first: 5) { edges { node { id recoveryRef status } } } }';
        case 'revenueReports':
          return '{ revenueReports(first: 5) { edges { node { id dataset status } } } }';
        case 'runRevenueAssuranceAssessment':
          return 'mutation { runRevenueAssuranceAssessment(input: { periodCode: "2026-07" }) { exposuresPersisted } }';
        case 'advanceRevenueExposureStage':
          return 'mutation { advanceRevenueExposureStage(input: { exposureId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, targetStage: under_investigation }) { id } }';
        case 'recordRevenueRecovery':
          return 'mutation { recordRevenueRecovery(input: { financialExposureId: "019b1000-0000-7000-8000-000000000099", confirmedBillingErrorZar: "50.00", authorisedCorrectionZar: "50.00", erpAdjustmentRef: "JRN-MTX", evidenceSummary: "Matrix verification summary" }) { id } }';
        case 'verifyRevenueRecovery':
          return 'mutation { verifyRevenueRecovery(input: { recoveryId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, verifiedAdjustmentZar: "50.00", confirmedRecoverableAmountZar: "50.00", actualRecoveredAmountZar: "50.00", verificationNote: "Matrix verification note" }) { id } }';
        case 'requestRevenueReport':
          return 'mutation { requestRevenueReport(input: { dataset: revenue_control_tower_executive, format: csv }) { id status } }';
        case 'serviceOverview':
          return '{ serviceOverview { totalCategories totalStandards openBacklogCount } }';
        case 'serviceCategories':
          return '{ serviceCategories { id code name domain } }';
        case 'upsertServiceCategory':
          return `mutation { upsertServiceCategory(input: { code: "MTX-SVC-${seq}", name: "Matrix Service Cat ${seq}", domain: other, isSynthetic: true }) { id } }`;
        case 'serviceStandards':
          return '{ serviceStandards { id standardCode resolutionTargetMinutes } }';
        case 'upsertServiceStandard':
          return `mutation { upsertServiceStandard(input: { standardCode: "MTX-STD-${seq}", name: "Matrix Standard ${seq}", serviceCategoryCode: "PARKS", priority: low, acknowledgementTargetMinutes: 60, responseTargetMinutes: 240, resolutionTargetMinutes: 1440, staleThresholdHours: 24, effectiveFrom: "2028-07-01", effectiveTo: "2029-07-01", isActive: false, isSynthetic: true }) { id } }`;
        case 'serviceRoutingConfigs':
          return '{ serviceRoutingConfigs { id routingCode responsibleDepartment } }';
        case 'upsertServiceRoutingConfig':
          return `mutation { upsertServiceRoutingConfig(input: { routingCode: "MTX-RTE-${seq}", serviceCategoryCode: "PARKS", orgUnitCode: "INFRA-DIR", responsibleDepartment: "Community Services", isActive: false, isSynthetic: true }) { id } }`;
        case 'serviceRequests':
          return '{ serviceRequests(first: 5) { edges { node { id externalReference normalisedStatus } } } }';
        case 'serviceRequestIntelligence':
          return '{ serviceRequestIntelligence(asOf: "2026-11-15T10:00:00.000Z") { totalRequestsEvaluated incorrectRoutingCount potentialDuplicateClusterCount } }';
        case 'importSyntheticServiceBaseline':
          return 'mutation { importSyntheticServiceBaseline(input: { metroCode: "NMA" }) { categoriesImported requestsImported } }';
        case 'governanceOverview':
          return '{ governanceOverview { totalPlans approvedVersions totalObjectives totalProgrammes } }';
        case 'strategicPlans':
          return '{ strategicPlans(first: 5) { edges { node { id code name planType } } } }';
        case 'strategicPlan':
          return '{ strategicPlan(id: "019b1000-0000-7000-8000-000000000099") { id code } }';
        case 'keyPerformanceAreas':
          return '{ keyPerformanceAreas { id code name } }';
        case 'strategicObjectives':
          return '{ strategicObjectives { id code name responsibleDepartment } }';
        case 'strategicProgrammes':
          return '{ strategicProgrammes { id code name status } }';
        case 'createStrategicPlan':
          return `mutation { createStrategicPlan(input: { code: "MTX-PLAN-${seq}", name: "Matrix Plan ${seq}", planType: municipal_strategy, cycleStartYear: 2026, cycleEndYear: 2027, initialVersionTitle: "Matrix v1", effectiveFrom: "2026-07-01", effectiveTo: "2027-06-30", isSynthetic: true }) { id } }`;
        case 'createStrategicPlanVersion':
          return 'mutation { createStrategicPlanVersion(input: { strategicPlanId: "019b1000-0000-7000-8000-000000000099", title: "Matrix v2", effectiveFrom: "2026-07-01", isSynthetic: true }) { id } }';
        case 'submitStrategicPlanVersion':
          return 'mutation { submitStrategicPlanVersion(planVersionId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'approveStrategicPlanVersion':
          return 'mutation { approveStrategicPlanVersion(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", councilResolutionRef: "RES-MTX-1" }) { id } }';
        case 'upsertKeyPerformanceArea':
          return 'mutation { upsertKeyPerformanceArea(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", code: "KPA-MTX", name: "Matrix KPA", isSynthetic: true }) { id } }';
        case 'upsertStrategicObjective':
          return 'mutation { upsertStrategicObjective(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", keyPerformanceAreaId: "019b1000-0000-7000-8000-000000000098", code: "OBJ-MTX", name: "Matrix Obj", responsibleDepartment: "Finance", isSynthetic: true }) { id } }';
        case 'upsertStrategicProgramme':
          return 'mutation { upsertStrategicProgramme(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", code: "PRG-MTX", name: "Matrix Prg", responsibleDepartment: "Finance", isSynthetic: true }) { id } }';
        case 'upsertStrategicInitiative':
          return 'mutation { upsertStrategicInitiative(input: { strategicProgrammeId: "019b1000-0000-7000-8000-000000000099", code: "INIT-MTX", name: "Matrix Init", isSynthetic: true }) { id } }';
        case 'linkObjectiveToProgramme':
          return 'mutation { linkObjectiveToProgramme(input: { strategicObjectiveId: "019b1000-0000-7000-8000-000000000099", strategicProgrammeId: "019b1000-0000-7000-8000-000000000098", isSynthetic: true }) { id } }';
        case 'importSyntheticGovernanceBaseline':
          return 'mutation { importSyntheticGovernanceBaseline(input: { metroCode: "NMA" }) { plansImported versionsImported } }';
        case 'serviceWorkOrders':
          return '{ serviceWorkOrders(first: 5) { edges { node { id externalWorkOrderRef normalisedStatus } } } }';
        case 'serviceWorkOrderReconciliation':
          return '{ serviceWorkOrderReconciliation(asOf: "2026-11-15T10:00:00.000Z") { totalRequestsEvaluated totalWorkOrdersEvaluated totalFindings } }';
        case 'serviceBacklogSnapshots':
          return '{ serviceBacklogSnapshots(limit: 10) { id snapshotDate scopeKey totalOpenCount } }';
        case 'serviceSlaClocks':
          return '{ serviceSlaClocks(limit: 10) { id entityRef status } }';
        case 'serviceEscalations':
          return '{ serviceEscalations(limit: 10) { id entityRef status level } }';
        case 'captureServiceBacklogSnapshot':
          return 'mutation { captureServiceBacklogSnapshot(input: { asOf: "2026-11-15T10:00:00.000Z" }) { id scopeKey totalOpenCount } }';
        case 'runServiceSlaAndEscalationPass':
          return 'mutation { runServiceSlaAndEscalationPass(input: { asOf: "2026-11-15T10:00:00.000Z" }) { clocksEvaluated totalBreachedClocks } }';
        case 'triggerServiceAssuranceJob':
          return 'mutation { triggerServiceAssuranceJob(input: { asOf: "2026-11-15T10:00:00.000Z" }) { outboxEventId queued } }';
        case 'importSyntheticServiceWorkOrders':
          return 'mutation { importSyntheticServiceWorkOrders(input: { metroCode: "NMA" }) { workOrdersImported linkedToRequests } }';
        case 'acknowledgeServiceEscalation':
          return 'mutation { acknowledgeServiceEscalation(input: { escalationId: "019b1000-0000-7000-8000-000000000099", note: "Matrix acknowledgement check" }) { id status } }';
        case 'serviceControlTower':
          return '{ serviceControlTower { periodCode totalRequests reportedResolvedCount verifiedResolvedCount } }';
        case 'serviceResolutions':
          return '{ serviceResolutions(limit: 10) { id resolutionRef verificationStatus isVerifiedResolution } }';
        case 'serviceRepeatFailures':
          return '{ serviceRepeatFailures(limit: 10) { id clusterKey occurrenceCount indicatorOnly } }';
        case 'servicePerformanceRollups':
          return '{ servicePerformanceRollups(limit: 10) { id periodCode scopeType scopeLabel } }';
        case 'serviceCitizenFeedback':
          return '{ serviceCitizenFeedback(limit: 10) { id feedbackRef rating } }';
        case 'serviceReports':
          return '{ serviceReports(first: 5) { edges { node { id dataset status } } } }';
        case 'requestServiceReport':
          return 'mutation { requestServiceReport(input: { dataset: service_control_tower_executive, format: csv }) { id status } }';
        case 'recordServiceResolution':
          return `mutation { recordServiceResolution(input: { resolutionRef: "RES-MTX-${seq}", serviceRequestId: "019b1000-0000-7000-8000-000000000099", reportedResolutionAt: "2026-11-15T10:00:00.000Z", reportedSummary: "Matrix resolution summary ${seq}", isSynthetic: true }) { id } }`;
        case 'attachServiceCompletionEvidence':
          return 'mutation { attachServiceCompletionEvidence(input: { serviceResolutionId: "019b1000-0000-7000-8000-000000000099", evidenceType: photo_after, title: "Matrix evidence photo", isSynthetic: true }) { id } }';
        case 'reviewServiceCompletionEvidence':
          return 'mutation { reviewServiceCompletionEvidence(input: { evidenceId: "019b1000-0000-7000-8000-000000000099", reviewStatus: accepted, reviewNote: "Matrix evidence review note" }) { id } }';
        case 'verifyServiceResolution':
          return 'mutation { verifyServiceResolution(input: { resolutionId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, targetStatus: verified, verificationNote: "Matrix independent verification note" }) { id } }';
        case 'detectServiceRepeatFailures':
          return 'mutation { detectServiceRepeatFailures { id clusterKey occurrenceCount } }';
        case 'updateServiceRepeatFailureStatus':
          return 'mutation { updateServiceRepeatFailureStatus(input: { repeatFailureId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: under_review, reviewNote: "Matrix repeat failure review" }) { id } }';
        case 'computeServicePerformanceRollups':
          return 'mutation { computeServicePerformanceRollups(input: { periodCode: "2026-11", asOf: "2026-11-15T10:00:00.000Z" }) { id scopeType scopeLabel } }';
        case 'recordServiceCitizenFeedback':
          return `mutation { recordServiceCitizenFeedback(input: { feedbackRef: "FB-MTX-${seq}", serviceRequestId: "019b1000-0000-7000-8000-000000000099", channel: web_portal, rating: 4, isSynthetic: true }) { id } }`;
        case 'governanceSdbipOverview':
          return '{ governanceSdbipOverview { totalPerformancePlans totalIndicators totalTargets totalScorecards } }';
        case 'performancePlans':
          return '{ performancePlans(first: 5) { edges { node { id code financialYearLabel } } } }';
        case 'indicatorDefinitions':
          return '{ indicatorDefinitions(first: 5) { edges { node { id code measurementType targetDirection } } } }';
        case 'indicatorBaselines':
          return '{ indicatorBaselines { id indicatorCode financialYearEnd } }';
        case 'indicatorTargets':
          return '{ indicatorTargets { id indicatorCode periodCode } }';
        case 'performanceScorecards':
          return '{ performanceScorecards { id code scorecardType allowCompositeScore } }';
        case 'createPerformancePlan':
          return `mutation { createPerformancePlan(input: { code: "SDBIP-MTX-${seq}", name: "Matrix SDBIP ${seq}", planScope: municipal_sdbip, financialYearEnd: 2027, responsibleDepartment: "PMS", initialVersionTitle: "Matrix v1", effectiveFrom: "2026-07-01", effectiveTo: "2027-06-30", isSynthetic: true }) { id } }`;
        case 'createPerformancePlanVersion':
          return 'mutation { createPerformancePlanVersion(input: { performancePlanId: "019b1000-0000-7000-8000-000000000099", title: "Matrix v2 Adjusted", effectiveFrom: "2027-01-01", isSynthetic: true }) { id } }';
        case 'submitPerformancePlanVersion':
          return 'mutation { submitPerformancePlanVersion(planVersionId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'approvePerformancePlanVersion':
          return 'mutation { approvePerformancePlanVersion(input: { planVersionId: "019b1000-0000-7000-8000-000000000099", mayorApprovalRef: "MAYOR-MTX-1" }) { id } }';
        case 'createIndicatorDefinition':
          return `mutation { createIndicatorDefinition(input: { code: "KPI-MTX-${seq}", name: "Matrix KPI ${seq}", responsibleDepartment: "Water", measurementType: percentage, targetDirection: higher_is_better, reportingFrequency: quarterly, aggregationMethod: average, unitOfMeasure: "%", calculationMethodology: "Num / Denom * 100", effectiveFrom: "2026-07-01", effectiveTo: "2027-06-30", isSynthetic: true }) { id } }`;
        case 'createIndicatorVersion':
          return 'mutation { createIndicatorVersion(input: { indicatorDefinitionId: "019b1000-0000-7000-8000-000000000099", calculationMethodology: "Revised matrix method", effectiveFrom: "2027-01-01", isSynthetic: true }) { id } }';
        case 'configureIndicatorBaseline':
          return 'mutation { configureIndicatorBaseline(input: { indicatorDefinitionId: "019b1000-0000-7000-8000-000000000099", financialYearEnd: 2026, baselineValue: "75.0000", sourceReference: "APR-MTX-2026", isSynthetic: true }) { id } }';
        case 'configureIndicatorTarget':
          return 'mutation { configureIndicatorTarget(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", periodType: annual, periodCode: "FY2026/27", periodStart: "2026-07-01", periodEnd: "2027-06-30", targetValue: "85.0000", isSynthetic: true }) { id } }';
        case 'upsertScorecard':
          return `mutation { upsertScorecard(input: { code: "SC-MTX-${seq}", name: "Matrix Scorecard ${seq}", scorecardType: municipal_executive, performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", isSynthetic: true }) { id } }`;
        case 'importSyntheticSdbipBaseline':
          return 'mutation { importSyntheticSdbipBaseline(input: { metroCode: "NMA" }) { plansImported indicatorsImported } }';
        case 'indigentOverview':
          return '{ indigentOverview { totalPolicies totalHouseholds accountlessHouseholds totalApplications } }';
        case 'indigentPolicies':
          return '{ indigentPolicies { id code deploymentMode } }';
        case 'indigentPolicyVersion':
          return '{ indigentPolicyVersion(id: "019b1000-0000-7000-8000-000000000099") { id versionNumber } }';
        case 'indigentHouseholds':
          return '{ indigentHouseholds(first: 5, includeUnmasked: false) { edges { node { id householdRef isMasked } } } }';
        case 'indigentHousehold':
          return '{ indigentHousehold(id: "019b1000-0000-7000-8000-000000000099", includeUnmasked: false) { id householdRef } }';
        case 'indigentApplications':
          return '{ indigentApplications(first: 5, includeUnmasked: false) { edges { node { id applicationRef status } } } }';
        case 'createIndigentPolicy':
          return `mutation { createIndigentPolicy(input: { code: "MTX-IND-${seq}", name: "Matrix Indigent Policy ${seq}", initialVersionTitle: "Matrix FY2029/30 v1", effectiveFrom: "2029-07-01", effectiveTo: "2030-07-01", incomeThresholdZar: "4500.00", isDemonstrationPolicy: true, isSynthetic: true, criteria: [{ criteriaCode: "INC-1", category: income, name: "Household Income Threshold" }] }) { id code } }`;
        case 'createIndigentPolicyVersion':
          return 'mutation { createIndigentPolicyVersion(input: { indigentPolicyId: "019b1000-0000-7000-8000-000000000099", title: "Matrix Draft Version", effectiveFrom: "2030-07-01", effectiveTo: "2031-07-01", incomeThresholdZar: "4800.00", isDemonstrationPolicy: true, isSynthetic: true, criteria: [{ criteriaCode: "INC-1", category: income, name: "Household Income Threshold" }] }) { id } }';
        case 'submitIndigentPolicyVersion':
          return 'mutation { submitIndigentPolicyVersion(policyVersionId: "019b1000-0000-7000-8000-000000000099") { id } }';
        case 'approveIndigentPolicyVersion':
          return 'mutation { approveIndigentPolicyVersion(input: { policyVersionId: "019b1000-0000-7000-8000-000000000099", expectedRowVersion: 1 }) { id } }';
        case 'upsertIndigentHousehold':
          return `mutation { upsertIndigentHousehold(input: { householdRef: "MTX-HH-${seq}", primaryAddressDisplay: "Site ${seq} Matrix Settlement", wardCode: "Ward 14", accountAssociationMode: informal_no_account, dwellingType: informal_settlement, declaredHouseholdSize: 3, isSynthetic: true }) { id householdRef } }`;
        case 'upsertHouseholdMember':
          return `mutation { upsertHouseholdMember(input: { householdId: "019b1000-0000-7000-8000-000000000099", memberRef: "MTX-MEM-${seq}", relationshipToHead: head, fullNameDisplay: "SYNTH Matrix Applicant", idType: sa_id, employmentStatus: unemployed, isSynthetic: true }) { id } }`;
        case 'createIndigentApplication':
          return `mutation { createIndigentApplication(input: { applicationRef: "MTX-APP-${seq}", householdId: "019b1000-0000-7000-8000-000000000099", channel: walk_in, hasMunicipalAccount: false, alternativeEvidenceUsed: true, isSynthetic: true }) { id } }`;
        case 'submitIndigentApplication':
          return 'mutation { submitIndigentApplication(input: { applicationId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1 }) { id } }';
        case 'importSyntheticIndigentBaseline':
          return 'mutation { importSyntheticIndigentBaseline(input: { metroCode: "NMA" }) { policiesImported householdsImported applicationsImported } }';
        case 'calculationMethodologies':
          return '{ calculationMethodologies(first: 5) { edges { node { id code formulaKind } } } }';
        case 'calculationExecutions':
          return '{ calculationExecutions(first: 5) { edges { node { id executionRef outcome } } } }';
        case 'performanceResults':
          return '{ performanceResults(first: 5) { edges { node { id indicatorCode effectiveOutcome } } } }';
        case 'performanceSubmissions':
          return '{ performanceSubmissions(first: 5) { edges { node { id submissionRef status } } } }';
        case 'performanceScorecard':
          return '{ performanceScorecard(scorecardId: "019b1000-0000-7000-8000-000000000099", reportingPeriodCode: "FY2026/27") { scorecardId totalIndicators } }';
        case 'budgetPerformance':
          return '{ budgetPerformance(financialYearEnd: 2027) { financialYearLabel accountingBasis verifiedRevenueRecoveriesZar } }';
        case 'registerCalculationMethodology':
          return `mutation { registerCalculationMethodology(input: { indicatorVersionId: "019b1000-0000-7000-8000-000000000099", code: "METH-MTX-${seq}", name: "Matrix Method ${seq}", formulaKind: percentage, sourceKind: m360_service, config: { metricKey: "service_sla_compliance_pct" }, isSynthetic: true }) { id } }`;
        case 'calculateIndicator':
          return 'mutation { calculateIndicator(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", reportingPeriodCode: "Q1", periodStart: "2026-07-01", periodEnd: "2026-09-30", suppliedNumerator: "80", suppliedDenominator: "100", isSynthetic: true }) { execution { id } } }';
        case 'submitPerformanceResult':
          return 'mutation { submitPerformanceResult(input: { indicatorResultId: "019b1000-0000-7000-8000-000000000099", narrativeSummary: "Matrix submission narrative", isSynthetic: true }) { id } }';
        case 'reviewPerformanceResult':
          return 'mutation { reviewPerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", reviewStage: "departmental_review", decision: approved_for_next_stage, reviewComment: "Matrix review note" }) { id } }';
        case 'approvePerformanceResult':
          return 'mutation { approvePerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", approvalComment: "Matrix approval comment" }) { id } }';
        case 'restatePerformanceResult':
          return 'mutation { restatePerformanceResult(input: { submissionId: "019b1000-0000-7000-8000-000000000099", revisedValue: "81.0000", restatementReason: "Matrix restatement test", supportingEvidenceRef: "EV-MTX-1", requestedBy: "matrix-other-requester" }) { adjustment { id } } }';
        case 'triggerGovernanceCalculationJob':
          return 'mutation { triggerGovernanceCalculationJob(input: { performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", indicatorVersionId: "019b1000-0000-7000-8000-000000000098", reportingPeriodCode: "Q1", periodStart: "2026-07-01", periodEnd: "2026-09-30", isSynthetic: true }) { queued } }';
        case 'importSyntheticGovernanceSprint3':
          return 'mutation { importSyntheticGovernanceSprint3(input: { metroCode: "NMA" }) { methodologiesImported resultsImported } }';
        case 'indigentAssessmentSummary':
          return '{ indigentAssessmentSummary { totalIncomeDeclarations totalEligibilityAssessments unavailableVerificationCount } }';
        case 'indigentIncomeDeclarations':
          return '{ indigentIncomeDeclarations(limit: 5) { id declarationRef sourceType } }';
        case 'indigentSocioeconomicAssessments':
          return '{ indigentSocioeconomicAssessments(limit: 5) { id assessmentRef vulnerabilityBand } }';
        case 'indigentEligibilityAssessments':
          return '{ indigentEligibilityAssessments(limit: 5) { id assessmentRef recommendedOutcome } }';
        case 'indigentVerificationRequests':
          return '{ indigentVerificationRequests(limit: 5) { id requestRef providerType status } }';
        case 'indigentFieldVerifications':
          return '{ indigentFieldVerifications(limit: 5) { id visitRef status } }';
        case 'recordIncomeDeclaration':
          return `mutation { recordIncomeDeclaration(input: { applicationId: "019b1000-0000-7000-8000-000000000099", declarationRef: "INC-MTX-${seq}", sourceType: undeclared, isSynthetic: true }) { id } }`;
        case 'verifyApplicationDocument':
          return 'mutation { verifyApplicationDocument(input: { incomeDeclarationId: "019b1000-0000-7000-8000-000000000099", documentVerificationStatus: verified }) { id } }';
        case 'runSocioeconomicAssessment':
          return 'mutation { runSocioeconomicAssessment(input: { applicationId: "019b1000-0000-7000-8000-000000000099", isSynthetic: true }) { id } }';
        case 'runEligibilityAssessment':
          return 'mutation { runEligibilityAssessment(input: { applicationId: "019b1000-0000-7000-8000-000000000099", isSynthetic: true }) { id } }';
        case 'reviewEligibilityAssessment':
          return 'mutation { reviewEligibilityAssessment(input: { assessmentId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, reviewNote: "Matrix review check" }) { id } }';
        case 'requestExternalVerification':
          return `mutation { requestExternalVerification(input: { applicationId: "019b1000-0000-7000-8000-000000000099", requestRef: "VER-MTX-${seq}", providerType: identity_simulated, authorisationBasis: "Matrix synthetic consent", isSynthetic: true }) { id } }`;
        case 'scheduleFieldVerification':
          return `mutation { scheduleFieldVerification(input: { applicationId: "019b1000-0000-7000-8000-000000000099", visitRef: "FV-MTX-${seq}", assignedOfficer: "matrix-officer", scheduledDate: "2026-11-25", isSynthetic: true }) { id } }`;
        case 'completeFieldVerification':
          return 'mutation { completeFieldVerification(input: { fieldVerificationId: "019b1000-0000-7000-8000-000000000099", expectedVersion: 1, status: completed_confirmed }) { id } }';
        case 'importSyntheticIndigentSprint8':
          return 'mutation { importSyntheticIndigentSprint8(input: { metroCode: "NMA" }) { incomeDeclarationsImported eligibilityAssessmentsComputed } }';
        case 'indigentLifecycleSummary':
          return '{ indigentLifecycleSummary { totalBeneficiaries totalRegistrations expiredRegistrations openAppeals } }';
        case 'indigentBeneficiaries':
          return '{ indigentBeneficiaries(first: 5, includeUnmasked: false) { edges { node { id beneficiaryRef status } } } }';
        case 'indigentRegistrations':
          return '{ indigentRegistrations(first: 5) { edges { node { id registrationRef status derivedExpiryStatus } } } }';
        case 'indigentRenewalApplications':
          return '{ indigentRenewalApplications { id renewalRef status } }';
        case 'indigentReassessments':
          return '{ indigentReassessments { id reassessmentRef status } }';
        case 'indigentAppeals':
          return '{ indigentAppeals { id appealRef status } }';
        case 'decideIndigentApplication':
          return 'mutation { decideIndigentApplication(input: { applicationId: "019b1000-0000-7000-8000-000000000099", outcome: approved, decisionNote: "Matrix authorised decision check." }) { applicationId } }';
        case 'updateIndigentRegistrationStatus':
          return 'mutation { updateIndigentRegistrationStatus(input: { registrationId: "019b1000-0000-7000-8000-000000000099", targetStatus: suspended, reason: "Matrix status update check." }) { id } }';
        case 'submitIndigentRenewal':
          return `mutation { submitIndigentRenewal(input: { registrationId: "019b1000-0000-7000-8000-000000000099", renewalRef: "REN-MTX-${seq}", channel: walk_in, isSynthetic: true }) { id } }`;
        case 'decideIndigentRenewal':
          return 'mutation { decideIndigentRenewal(input: { renewalApplicationId: "019b1000-0000-7000-8000-000000000099", outcome: approved, decisionReason: "Matrix renewal decision." }) { id } }';
        case 'createIndigentReassessment':
          return `mutation { createIndigentReassessment(input: { registrationId: "019b1000-0000-7000-8000-000000000099", reassessmentRef: "REASS-MTX-${seq}", triggerType: scheduled_annual, triggerReason: "Matrix reassessment trigger.", isSynthetic: true }) { id } }`;
        case 'verifyIndigentReassessment':
          return 'mutation { verifyIndigentReassessment(input: { reassessmentId: "019b1000-0000-7000-8000-000000000099", outcomeStatus: completed_retained, verificationNote: "Matrix verification note." }) { id } }';
        case 'lodgeIndigentAppeal':
          return `mutation { lodgeIndigentAppeal(input: { applicationId: "019b1000-0000-7000-8000-000000000099", appealRef: "APL-MTX-${seq}", appealGrounds: "Matrix appeal grounds submitted for verification.", isSynthetic: true }) { id } }`;
        case 'decideIndigentAppeal':
          return `mutation { decideIndigentAppeal(input: { appealId: "019b1000-0000-7000-8000-000000000099", decisionRef: "APLDEC-MTX-${seq}", outcome: upheld, decisionRationale: "Matrix independent appeal decision check." }) { id } }`;
        case 'importSyntheticIndigentSprint9':
          return 'mutation { importSyntheticIndigentSprint9(input: { metroCode: "NMA" }) { beneficiariesImported registrationsImported appealsImported } }';
        case 'evidencePortfolios':
          return '{ evidencePortfolios(first: 5) { edges { node { id portfolioRef completenessStatus } } } }';
        case 'evidencePortfolio':
          return '{ evidencePortfolio(id: "019b1000-0000-7000-8000-000000000099") { id portfolioRef } }';
        case 'evidenceVerificationResults':
          return '{ evidenceVerificationResults(first: 5) { edges { node { id verificationRef verificationStatus } } } }';
        case 'governanceReportSnapshots':
          return '{ governanceReportSnapshots(first: 5) { edges { node { id snapshotCode approvalStatus } } } }';
        case 'governanceReportSnapshot':
          return '{ governanceReportSnapshot(id: "019b1000-0000-7000-8000-000000000099") { id snapshotCode } }';
        case 'createEvidencePortfolio':
          return `mutation { createEvidencePortfolio(input: { portfolioRef: "POE-MTX-${seq}", indicatorResultId: "019b1000-0000-7000-8000-000000000099", title: "Matrix Portfolio ${seq}", requiredCategories: [document], isSynthetic: true }) { id } }`;
        case 'registerEvidence':
          return `mutation { registerEvidence(input: { portfolioId: "019b1000-0000-7000-8000-000000000099", itemRef: "EV-MTX-${seq}", category: document, title: "Matrix Evidence Item ${seq}", sourceSystemCode: "M360", sourceRecordRef: "REC-${seq}", reportingPeriodCode: "Q1", checksumSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", isSynthetic: true }) { id } }`;
        case 'addEvidenceReference':
          return `mutation { addEvidenceReference(input: { evidenceItemId: "019b1000-0000-7000-8000-000000000099", targetEntityType: document, targetEntityId: "doc-${seq}", sourceSystemCode: "M360", sourceRecordRef: "REC-${seq}", reportingPeriodCode: "Q1", isSynthetic: true }) { id } }`;
        case 'verifyEvidence':
          return 'mutation { verifyEvidence(input: { evidenceItemId: "019b1000-0000-7000-8000-000000000099", verificationStatus: adequate, verificationComment: "Matrix verification check." }) { id } }';
        case 'reconcilePerformanceEvidence':
          return 'mutation { reconcilePerformanceEvidence(input: { portfolioId: "019b1000-0000-7000-8000-000000000099", reviewerNotes: "Matrix reconciliation review." }) { exceptionOutcome } }';
        case 'captureGovernanceReportSnapshot':
          return `mutation { captureGovernanceReportSnapshot(input: { snapshotCode: "SNAP-MTX-${seq}", snapshotType: sdbip_quarterly, title: "Matrix Snapshot ${seq}", performancePlanVersionId: "019b1000-0000-7000-8000-000000000099", reportingPeriodCode: "Q1", financialYearEnd: 2027, isSynthetic: true }) { id } }`;
        case 'approveGovernanceReportSnapshot':
          return 'mutation { approveGovernanceReportSnapshot(input: { snapshotId: "019b1000-0000-7000-8000-000000000099", approvalNotes: "Matrix approval check." }) { id } }';
        case 'importSyntheticGovernanceSprint4':
          return 'mutation { importSyntheticGovernanceSprint4(input: { metroCode: "NMA" }) { portfoliosImported verificationsRecorded } }';
        case 'indigentBenefitsSummary':
          return '{ indigentBenefitsSummary { totalBenefitTypes totalBenefitPackages totalBenefitAllocations totalDebtReliefApplications } }';
        case 'indigentBenefitTypes':
          return '{ indigentBenefitTypes { id code category unitType isDemonstrationSchedule } }';
        case 'indigentBenefitPackages':
          return '{ indigentBenefitPackages { id packageCode eligibilityTier packageSnapshotSha256 } }';
        case 'indigentBenefitAllocations':
          return '{ indigentBenefitAllocations(first: 5) { edges { node { id allocationRef associationMode allocationStatus deliveryState } } } }';
        case 'indigentDebtReliefApplications':
          return '{ indigentDebtReliefApplications(first: 5) { edges { node { id debtReliefRef status requiresExternalErpExecution } } } }';
        case 'upsertIndigentBenefitType':
          return `mutation { upsertIndigentBenefitType(input: { code: "BT-MTX-${seq}", name: "Matrix Benefit Type ${seq}", category: free_basic_water, unitType: kilolitres_per_month, monthlyQuantityAllowance: "6.0000", isDemonstrationSchedule: true, isSynthetic: true }) { id } }`;
        case 'upsertIndigentBenefitPackage':
          return `mutation { upsertIndigentBenefitPackage(input: { policyVersionId: "019b1000-0000-7000-8000-000000000099", packageCode: "PKG-MTX-${seq}", name: "Matrix Benefit Package ${seq}", eligibilityTier: "tier_1", entitlements: [{ benefitTypeCode: "FBW-WATER", defaultAssociationMode: direct_municipal_account }], isDemonstrationPackage: true, isSynthetic: true }) { id } }`;
        case 'createIndigentBenefitAllocation':
          return `mutation { createIndigentBenefitAllocation(input: { registrationId: "019b1000-0000-7000-8000-000000000099", benefitPackageId: "019b1000-0000-7000-8000-000000000098", benefitTypeId: "019b1000-0000-7000-8000-000000000097", allocationRef: "ALLOC-MTX-${seq}", associationMode: informal_settlement_voucher, effectiveFrom: "2026-07-01", effectiveTo: "2027-06-30", isSynthetic: true }) { id } }`;
        case 'authoriseIndigentBenefitAllocation':
          return 'mutation { authoriseIndigentBenefitAllocation(input: { allocationId: "019b1000-0000-7000-8000-000000000099" }) { id } }';
        case 'updateIndigentBenefitAllocationStatus':
          return 'mutation { updateIndigentBenefitAllocationStatus(input: { allocationId: "019b1000-0000-7000-8000-000000000099", targetStatus: suspended, reason: "Matrix status transition check." }) { id } }';
        case 'linkBenefitAllocationAccountMeter':
          return 'mutation { linkBenefitAllocationAccountMeter(input: { allocationId: "019b1000-0000-7000-8000-000000000099", associationMode: informal_settlement_voucher }) { id } }';
        case 'createIndigentDebtReliefApplication':
          return `mutation { createIndigentDebtReliefApplication(input: { registrationId: "019b1000-0000-7000-8000-000000000099", debtReliefRef: "DR-MTX-${seq}", arrearsBalanceAsOfZar: "1000.00", requestedWriteOffZar: "500.00", writeOffConditionSummary: "Matrix debt relief check.", isSynthetic: true }) { id } }`;
        case 'decideIndigentDebtReliefApplication':
          return 'mutation { decideIndigentDebtReliefApplication(input: { debtReliefApplicationId: "019b1000-0000-7000-8000-000000000099", outcome: approved_for_erp_instruction, approvedWriteOffZar: "500.00", decisionNote: "Matrix authorised debt relief decision check." }) { id } }';
        case 'confirmIndigentDebtReliefApplied':
          return 'mutation { confirmIndigentDebtReliefApplied(input: { debtReliefApplicationId: "019b1000-0000-7000-8000-000000000099", verifiedAppliedZar: "500.00", erpJournalRef: "ERP-JRN-MTX-1", verificationNote: "Matrix ERP journal verification." }) { id } }';
        case 'importSyntheticIndigentSprint10':
          return 'mutation { importSyntheticIndigentSprint10(input: { metroCode: "NMA" }) { benefitTypesImported benefitPackagesImported allocationsImported debtReliefImported } }';
        default:
          throw new Error(`No matrix test query defined for operation ${op}`);
      }
    };

    const roles = [
      'tenant_admin',
      'analyst',
      'auditor',
      'integration_operator',
      'research_viewer',
      'platform_admin',
    ];
    const roleTokens: Record<string, string> = {};
    for (const role of roles) {
      roleTokens[role] = await signToken({
        sub: `matrix-${role}`,
        m360_tenants: ['demo-a'],
        realm_access: { roles: [role] },
        amr: ['pwd', 'otp'],
      });
    }

    for (const [op, expectations] of Object.entries(MATRIX.operations)) {
      for (const [role, expected] of Object.entries(expectations)) {
        const res = await gql(buildQuery(op), { token: roleTokens[role]!, tenant: 'demo-a' });
        const errCode = res.errors?.[0]?.extensions.code;
        if (expected === 'deny') {
          expect({ op, role, errCode }).toEqual({ op, role, errCode: 'FORBIDDEN' });
        } else {
          // Allowed operations must never return FORBIDDEN or UNAUTHENTICATED (e.g. replay returns NOT_FOUND on missing id).
          expect(errCode).not.toBe('FORBIDDEN');
          expect(errCode).not.toBe('UNAUTHENTICATED');
        }
      }
    }
  }, 660_000);

  it('enforces Layer-3 CASL org_unit scoping inside a single tenant (ADR-0021)', async () => {
    const adminToken = await signToken({
      sub: 'admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const listAll = await gql('{ orgUnits(first: 20) { edges { node { id code } } } }', {
      token: adminToken,
      tenant: 'demo-a',
    });
    const units = listAll.data!.orgUnits.edges.map((e: any) => e.node) as { id: string; code: string }[];
    const waterEnt = units.find((u) => u.code === 'WATER-ENT')!;
    const finDept = units.find((u) => u.code === 'FIN-DEPT')!;

    // Seed a tenant-local user_profile + role_assignment + org_unit scope limited strictly to WATER-ENT.
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const profile = await tx.db.userProfile.create({
          data: {
            municipalityId: tx.tenantId,
            oidcSubject: 'scoped-analyst-a',
            displayName: 'Scoped Analyst A',
            isSynthetic: true,
          },
        });
        const assignment = await tx.db.roleAssignment.create({
          data: {
            municipalityId: tx.tenantId,
            userId: profile.id,
            roleCode: 'analyst',
            validFrom: new Date('2026-07-01T00:00:00Z'),
          },
        });
        await tx.db.assignmentScope.create({
          data: {
            municipalityId: tx.tenantId,
            assignmentId: assignment.id,
            scopeType: ScopeType.org_unit,
            refId: waterEnt.id,
          },
        });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    const scopedToken = await signToken({
      sub: 'scoped-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: [] }, // role granted via tenant.role_assignment with org_unit scope
      amr: ['otp'],
    });

    const scopedList = await gql('{ orgUnits(first: 20) { edges { node { id code } } } }', {
      token: scopedToken,
      tenant: 'demo-a',
    });
    expect(scopedList.errors).toBeUndefined();
    expect(scopedList.data!.orgUnits.edges.map((e: any) => e.node.code)).toEqual(['WATER-ENT']);

    // Out-of-scope org unit in the SAME tenant returns null (Layer 2 + Layer 3).
    const outOfScope = await gql('query($id: ID!) { orgUnit(id: $id) { id code } }', {
      token: scopedToken,
      tenant: 'demo-a',
      variables: { id: finDept.id },
    });
    expect(outOfScope.errors).toBeUndefined();
    expect(outOfScope.data!.orgUnit).toBeNull();
  });

  it('enforces OIDC expiry, MFA assertions, per-tenant mfa_policy, and JWKS rotation (E3-1, E3-2)', async () => {
    const expired = await signToken(
      { sub: 'u-exp', m360_tenants: ['demo-a'], realm_access: { roles: ['analyst'] }, amr: ['pwd', 'otp'] },
      { expiresIn: '-30s' },
    );
    expect((await gql('{ me { subject } }', { token: expired })).errors?.[0]?.extensions.code).toBe(
      'UNAUTHENTICATED',
    );

    const noMfa = await signToken({
      sub: 'u-nomfa',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd'],
      acr: '1',
    });
    expect((await gql('{ me { subject } }', { token: noMfa })).errors?.[0]?.extensions.code).toBe(
      'UNAUTHENTICATED',
    );

    activeJwks = [key2.publicJwk];
    try {
      const rotatedToken = await signToken(
        { sub: 'u-rotated', m360_tenants: ['demo-b'], realm_access: { roles: ['analyst'] }, amr: ['totp'] },
        { key: key2 },
      );
      const res = await gql('{ tenant { slug demarcationCode licensedModules } }', { token: rotatedToken });
      expect(res.errors).toBeUndefined();
      expect(res.data!.tenant).toEqual({
        slug: 'demo-b',
        demarcationCode: 'EKU',
        licensedModules: ['connect', 'research'],
      });
    } finally {
      activeJwks = [key1.publicJwk];
    }

    const migrator = createPlatformClient({ connectionString: db.migratorUrl, poolMax: 1 });
    try {
      await migrator.tenant.update({
        where: { slug: 'demo-b' },
        data: { mfaPolicy: { requiredAmr: ['hwk'], requiredAcr: ['urn:m360:loa:hwk'] } },
      });
      const otpOnly = await signToken({
        sub: 'u-b',
        m360_tenants: ['demo-b'],
        realm_access: { roles: ['analyst'] },
        amr: ['otp'],
      });
      const hwkToken = await signToken({
        sub: 'u-b',
        m360_tenants: ['demo-b'],
        realm_access: { roles: ['analyst'] },
        amr: ['hwk'],
      });
      expect((await gql('{ tenant { slug } }', { token: otpOnly })).errors?.[0]?.extensions.code).toBe(
        'UNAUTHENTICATED',
      );
      expect((await gql('{ tenant { slug } }', { token: hwkToken })).data!.tenant.slug).toBe('demo-b');
    } finally {
      await migrator.tenant.update({ where: { slug: 'demo-b' }, data: { mfaPolicy: Prisma.DbNull } });
      await migrator.$disconnect();
    }
  });

  it('isolates tenants across header replay, id/cursor/parentId probes, Idempotency-Key, and hash-chained audit', async () => {
    const adminA = await signToken({
      sub: 'admin-iso-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-iso-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Cross-tenant header replay -> FORBIDDEN.
    expect(
      (await gql('{ tenant { slug } }', { token: adminA, tenant: 'demo-b' })).errors?.[0]?.extensions.code,
    ).toBe('FORBIDDEN');
    expect(
      (await gql('{ tenant { slug } }', { token: adminA, tenant: 'unknown-metro' })).errors?.[0]?.extensions
        .code,
    ).toBe('FORBIDDEN');

    // Cross-tenant ID & cursor probing.
    const listB = await gql('{ orgUnits(first: 10) { edges { cursor node { id code } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    const demoBId: string = listB.data!.orgUnits.edges[0].node.id;
    const demoBCursor: string = listB.data!.orgUnits.edges[0].cursor;

    const probeId = await gql('query($id: ID!) { orgUnit(id: $id) { id } }', {
      token: adminA,
      tenant: 'demo-a',
      variables: { id: demoBId },
    });
    expect(probeId.data!.orgUnit).toBeNull();

    const probeCursor = await gql(
      'query($after: String) { orgUnits(first: 20, after: $after) { edges { node { code } } } }',
      {
        token: adminA,
        tenant: 'demo-a',
        variables: { after: demoBCursor },
      },
    );
    expect(probeCursor.data!.orgUnits.edges.some((e: any) => e.node.code === 'CARE-DEPT')).toBe(false);

    // Cross-tenant parentId fails.
    const crossParent = await gql(
      'mutation($input: CreateOrgUnitInput!) { createOrgUnit(input: $input) { id } }',
      {
        token: adminA,
        tenant: 'demo-a',
        variables: { input: { code: 'EVIL-CHILD', name: 'Evil', kind: 'depot', parentId: demoBId } },
      },
    );
    expect(crossParent.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Idempotency-Key: create once, replay returns identical ID, mismatched payload returns CONFLICT.
    const createQuery =
      'mutation($input: CreateOrgUnitInput!) { createOrgUnit(input: $input) { id code isSynthetic } }';
    const payload = { code: 'IDEM-DEPOT', name: 'Demo A Idempotent Depot', kind: 'depot' };
    const firstCreate = await gql(createQuery, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-create-001',
      variables: { input: payload },
    });
    expect(firstCreate.errors).toBeUndefined();
    const createdId: string = firstCreate.data!.createOrgUnit.id;

    const replayed = await gql(createQuery, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-create-001',
      variables: { input: payload },
    });
    expect(replayed.errors).toBeUndefined();
    expect(replayed.data!.createOrgUnit.id).toBe(createdId);

    const conflict = await gql(createQuery, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-create-001',
      variables: { input: { ...payload, name: 'Different Name' } },
    });
    expect(conflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Audit chain reflects the create under demo-a and is intact, while demo-b sees zero demo-a audit events.
    const auditA = await gql(
      '{ auditEvents(first: 10, filter: { action: "org_unit.create" }) { edges { node { objectId actor hash } } } verifyAuditChain { valid checkedCount } }',
      {
        token: adminA,
        tenant: 'demo-a',
      },
    );
    expect(auditA.errors).toBeUndefined();
    expect(auditA.data!.auditEvents.edges.some((e: any) => e.node.objectId === createdId)).toBe(true);
    expect(auditA.data!.verifyAuditChain.valid).toBe(true);

    const auditB = await gql('{ auditEvents(first: 10) { edges { node { objectId } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(auditB.data!.auditEvents.edges.some((e: any) => e.node.objectId === createdId)).toBe(false);
  });

  it('isolates dead-letter inspection and audited replay per tenant (E4-6)', async () => {
    const queue = new Queue(QueueName.DomainEvents, { prefix: 'm360', connection: valkeyConnection });
    const failingWorker = new Worker(
      QueueName.DomainEvents,
      () => {
        throw new UnrecoverableError('simulated dead letter failure');
      },
      { prefix: 'm360', connection: valkeyConnection },
    );

    const jobIdA = 'dlq-job-demo-a';
    const jobIdB = 'dlq-job-demo-b';
    try {
      await queue.add(
        'domain.outbox_event',
        { idempotencyKey: jobIdA, correlationId: 'corr-dlq-a', tenantId: DEMO_TENANTS[0].id, payload: {} },
        { jobId: jobIdA },
      );
      await queue.add(
        'domain.outbox_event',
        { idempotencyKey: jobIdB, correlationId: 'corr-dlq-b', tenantId: DEMO_TENANTS[1].id, payload: {} },
        { jobId: jobIdB },
      );

      // Wait until both jobs land in the failed set.
      for (let i = 0; i < 40; i++) {
        const failed = await queue.getJobs(['failed']);
        if (failed.some((j) => j.id === jobIdA) && failed.some((j) => j.id === jobIdB)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      await failingWorker.close();

      const operatorA = await signToken({
        sub: 'int-op-a',
        m360_tenants: ['demo-a'],
        realm_access: { roles: ['integration_operator'] },
        amr: ['otp'],
      });
      const auditorA = await signToken({
        sub: 'auditor-a',
        m360_tenants: ['demo-a'],
        realm_access: { roles: ['auditor'] },
        amr: ['otp'],
      });

      // Operator A sees ONLY demo-a's failed job, never demo-b's.
      const listA = await gql(
        '{ deadLetterJobs(queue: domain_events, first: 20) { edges { node { id failedReason } } } }',
        {
          token: operatorA,
          tenant: 'demo-a',
        },
      );
      expect(listA.errors).toBeUndefined();
      expect(listA.data!.deadLetterJobs.edges.map((e: any) => e.node.id)).toEqual([jobIdA]);

      // Operator A attempting to replay demo-b's job receives NOT_FOUND.
      const replayB = await gql(
        'mutation($id: ID!) { replayDeadLetterJob(input: { queue: domain_events, jobId: $id }) { replayed } }',
        { token: operatorA, tenant: 'demo-a', variables: { id: jobIdB } },
      );
      expect(replayB.errors?.[0]?.extensions.code).toBe('NOT_FOUND');

      // Operator A replaying demo-a's job succeeds and records a hash-chained audit_event.
      const replayA = await gql(
        'mutation($id: ID!) { replayDeadLetterJob(input: { queue: domain_events, jobId: $id }) { jobId replayed } }',
        { token: operatorA, tenant: 'demo-a', variables: { id: jobIdA } },
      );
      expect(replayA.errors).toBeUndefined();
      expect(replayA.data!.replayDeadLetterJob).toEqual({ jobId: jobIdA, replayed: true });

      const auditCheck = await gql(
        '{ auditEvents(first: 10, filter: { action: "dead_letter.replay" }) { edges { node { objectId actor } } } verifyAuditChain { valid } }',
        { token: auditorA, tenant: 'demo-a' },
      );
      expect(auditCheck.data!.auditEvents.edges[0].node).toEqual({ objectId: jobIdA, actor: 'int-op-a' });
      expect(auditCheck.data!.verifyAuditChain.valid).toBe(true);
    } finally {
      await queue.close();
    }
  });
});
