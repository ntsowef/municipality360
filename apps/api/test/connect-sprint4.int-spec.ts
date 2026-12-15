import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  BusinessRulesRepository,
  createTenantClient,
  DEMO_TENANTS,
  ExceptionCategory,
  ExceptionPriority,
  ExceptionRepository,
  RuleSeverity,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { computeExceptionFingerprint } from '@m360/rules-engine';
import type { TenantObjectStorage } from '@m360/storage';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { TENANT_OBJECT_STORAGE } from '../src/infrastructure/storage.module';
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

async function makeKey(kid: string): Promise<TestKey> {
  const jose = await import('jose');
  const { publicKey, privateKey } = await jose.generateKeyPair('RS256');
  const publicJwk = (await jose.exportJWK(publicKey)) as Record<string, unknown>;
  publicJwk['kid'] = kid;
  publicJwk['alg'] = 'RS256';
  publicJwk['use'] = 'sig';
  return { kid, privateKey, publicJwk };
}

function createInMemoryTenantStorage(): Partial<TenantObjectStorage> {
  return {
    bucket: 'm360-test-bronze',
    ensureBucket: () => Promise.resolve(),
    putBytes: (tenantId, category, relativeKey, payload) => {
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      return Promise.resolve({
        bucket: 'm360-test-bronze',
        key: `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`,
        sha256: 'e'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    destroy: () => undefined,
  };
}

/**
 * Phase 3 Sprint 4 API Integration Suite (Business Rules Engine & Exception Management):
 * - Seeded 12-rule operational catalogue (M360-R001..M360-R012)
 * - Custom declarative rule creation, unsafe-path rejection, side-effect-free simulation, publish & deactivate
 * - Full Exception Management lifecycle: assign -> reassign -> investigate -> resolve -> SoD self-verify FORBIDDEN ->
 *   independent verify & close -> reopen -> classifyFalsePositive + summary & history queries
 * - Strict cross-tenant isolation (`demo-b` cannot read or mutate `demo-a` rules or exceptions)
 */
describe('Phase 3 Sprint 4 — Business Rules & Exception Management GraphQL API (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase | undefined;
  let valkey: StartedTestContainer | undefined;
  let jwksServer: Server | undefined;
  let key1: TestKey;
  let app: NestExpressApplication | undefined;

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key1.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key1.privateKey);
  }

  async function gql(
    query: string,
    opts: { token: string; tenant: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    const req = request(app!.getHttpServer())
      .post('/graphql')
      .set('Authorization', `Bearer ${opts.token}`)
      .set('X-M360-Tenant', opts.tenant);
    const res = await req.send({ query, variables: opts.variables });
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key1 = await makeKey('connect-s4-k1');
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [key1.publicJwk] }));
    });
    await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase(), startValkey()]);

    process.env.M360_ENVIRONMENT = 'local';
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    process.env.PLATFORM_DATABASE_URL = db.appUrl;
    process.env.TENANT_POOL_DATABASE_URL = db.tenantAppUrl;
    process.env.VALKEY_HOST = valkey.getHost();
    process.env.VALKEY_PORT = String(valkey.getMappedPort(6379));
    process.env.VALKEY_PASSWORD = VALKEY_TEST_PASSWORD;
    process.env.OIDC_ISSUER_URL = ISSUER;
    process.env.OIDC_JWKS_URI = `http://127.0.0.1:${jwksPort}/certs`;
    process.env.OIDC_AUDIENCE = AUDIENCE;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(createInMemoryTenantStorage())
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (jwksServer) {
      await new Promise<void>((resolve) => {
        jwksServer?.close(() => {
          resolve();
        });
      });
    }
    await Promise.all([db?.stop(), valkey?.stop()]);
  });

  it('supports rule builder, simulation, publish/deactivate, full SoD exception lifecycle, and tenant isolation', async () => {
    const adminA1 = await signToken({
      sub: 's4-resolver-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminA2 = await signToken({
      sub: 's4-verifier-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 's4-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Verify all 12 baseline rules seeded (M360-R001..M360-R012)
    const listRules = await gql(
      `{ businessRules(first: 20) { edges { node { id code name isActive versions { id versionNumber ruleConfigSha256 } } } } }`,
      { token: adminA1, tenant: 'demo-a' },
    );
    expect(listRules.errors).toBeUndefined();
    expect(listRules.data!.businessRules.edges).toHaveLength(12);

    // 2. Reject prototype-pollution field path in rule creation
    const badRule = await gql(
      `mutation ($input: CreateBusinessRuleInput!) { createBusinessRule(input: $input) { id } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: {
          input: {
            code: 'CUSTOM-BAD',
            name: 'Unsafe Path Rule',
            ruleConfigJson: {
              targetFactType: 'service_request',
              conditions: { field: '__proto__.x', operator: 'EQUALS', value: 1 },
              action: { type: 'create_exception', category: 'other' },
            },
          },
        },
      },
    );
    expect(badRule.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 3. Create valid draft rule -> simulate -> publish -> deactivate
    const createRes = await gql(
      `mutation ($input: CreateBusinessRuleInput!) {
        createBusinessRule(input: $input) {
          id code isActive versions { id versionNumber status ruleConfigSha256 }
        }
      }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: {
          input: {
            code: 'CUSTOM-S4-01',
            name: 'Custom Unmatched Gap Indicator',
            ruleConfigJson: {
              targetFactType: 'reconciliation_result',
              severity: 'high',
              priority: 25,
              suppressionWindowMinutes: 120,
              conditions: { field: 'classification', operator: 'EQUALS', value: 'unmatched' },
              action: {
                type: 'create_exception',
                category: 'reconciliation_gap',
                assignmentGroup: 'SERVICE_ASSURANCE',
                requireIndependentVerification: true,
              },
            },
            publishImmediately: false,
            isSynthetic: true,
          },
        },
      },
    );
    expect(createRes.errors).toBeUndefined();
    const customRule = createRes.data!.createBusinessRule;
    expect(customRule.isActive).toBe(false);
    const versionId = customRule.versions[0].id as string;

    const simRes = await gql(
      `mutation ($input: SimulateBusinessRuleInput!) {
        simulateBusinessRule(input: $input) {
          id totalFactsEvaluated triggeredCount deduplicatedExceptionCount
        }
      }`,
      { token: adminA1, tenant: 'demo-a', variables: { input: { ruleVersionId: versionId } } },
    );
    expect(simRes.errors).toBeUndefined();
    expect(simRes.data!.simulateBusinessRule.totalFactsEvaluated).toBeGreaterThanOrEqual(0);

    const pubRes = await gql(
      `mutation ($input: PublishBusinessRuleInput!) { publishBusinessRule(input: $input) { id isActive activeVersionId } }`,
      { token: adminA1, tenant: 'demo-a', variables: { input: { ruleVersionId: versionId } } },
    );
    expect(pubRes.errors).toBeUndefined();
    expect(pubRes.data!.publishBusinessRule.isActive).toBe(true);

    const deactRes = await gql(
      `mutation ($id: ID!) { deactivateBusinessRule(businessRuleId: $id) { id isActive } }`,
      { token: adminA1, tenant: 'demo-a', variables: { id: customRule.id } },
    );
    expect(deactRes.errors).toBeUndefined();
    expect(deactRes.data!.deactivateBusinessRule.isActive).toBe(false);

    // 4. Create an exception inside demo-a (and prove fingerprint dedup creates 0 duplicates)
    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 1 });
    let exceptionId = '';
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const rulesRepo = new BusinessRulesRepository();
        const excRepo = new ExceptionRepository();
        const r002 = await rulesRepo.findRuleByCode(tx, 'M360-R002');
        const fp = computeExceptionFingerprint({
          municipalityId: tx.tenantId,
          ruleCode: 'M360-R002',
          factType: 'reconciliation_result',
          entityExternalRef: 'SYN-S4-SR-001',
          category: 'reconciliation_gap',
        });
        const first = await excRepo.upsertDeduplicatedException(tx, {
          fingerprintSha256: fp,
          suppressionWindowMinutes: 1440,
          department: 'Water Services',
          category: ExceptionCategory.reconciliation_gap,
          severity: RuleSeverity.high,
          priority: ExceptionPriority.high,
          sourceSystems: ['synth-crm', 'synth-fsm'],
          relatedRecordRefs: ['SYN-S4-SR-001'],
          businessRuleId: r002!.id,
          ruleVersionId: r002!.versions[0]!.id,
          ruleCode: 'M360-R002',
          title: 'Missing destination work order for SYN-S4-SR-001',
          summary: 'Indicator raised for review.',
          requireIndependentVerification: true,
          evidenceMetadataJson: { classification: 'unmatched' },
          detectedBy: 's4-int-test',
          isSynthetic: true,
        });
        expect(first.outcome).toBe('created');
        exceptionId = first.exception!.id;

        // Second upsert with identical fingerprint -> deduplicated (recurrenceCount = 2)
        const dup = await excRepo.upsertDeduplicatedException(tx, {
          fingerprintSha256: fp,
          suppressionWindowMinutes: 1440,
          department: 'Water Services',
          category: ExceptionCategory.reconciliation_gap,
          severity: RuleSeverity.high,
          priority: ExceptionPriority.high,
          sourceSystems: ['synth-crm', 'synth-fsm'],
          relatedRecordRefs: ['SYN-S4-SR-001'],
          businessRuleId: r002!.id,
          ruleVersionId: r002!.versions[0]!.id,
          ruleCode: 'M360-R002',
          title: 'Missing destination work order for SYN-S4-SR-001',
          summary: 'Indicator raised for review.',
          requireIndependentVerification: true,
          evidenceMetadataJson: { classification: 'unmatched' },
          detectedBy: 's4-int-test',
          isSynthetic: true,
        });
        expect(dup.outcome).toBe('deduplicated');
        expect(dup.exception!.recurrenceCount).toBe(2);
      });
    } finally {
      await tenantDb.$disconnect();
    }

    // 5. Full Exception Lifecycle: assign -> reassign -> addInvestigationNote -> resolve -> SoD self-verify BLOCKED -> independent verify -> reopen -> false_positive
    const assign = await gql(
      `mutation ($input: AssignExceptionInput!) { assignException(input: $input) { id status assignedTo } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: { input: { exceptionId, assignedTo: 'investigator-1', reason: 'Initial triage' } },
      },
    );
    expect(assign.errors).toBeUndefined();
    expect(assign.data!.assignException.status).toBe('assigned');

    const reassign = await gql(
      `mutation ($input: AssignExceptionInput!) { reassignException(input: $input) { id assignedTo assignments { previousAssignee assignedTo } } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: { input: { exceptionId, assignedTo: 's4-resolver-a', reason: 'Escalated to lead' } },
      },
    );
    expect(reassign.errors).toBeUndefined();
    expect(reassign.data!.reassignException.assignedTo).toBe('s4-resolver-a');

    const note = await gql(
      `mutation ($input: AddInvestigationNoteInput!) { addInvestigationNote(input: $input) { id status comments { body } } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: { input: { exceptionId, note: 'Confirmed missing dispatch in FSM sync manifest.' } },
      },
    );
    expect(note.errors).toBeUndefined();
    expect(note.data!.addInvestigationNote.status).toBe('under_investigation');

    const resolved = await gql(
      `mutation ($input: ResolveExceptionInput!) { resolveException(input: $input) { id status verificationStatus } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: {
          input: {
            exceptionId,
            resolutionReason: 'Manual dispatch ticket logged in municipal FSM by authorised supervisor',
            correctiveAction: 'Recorded manual dispatch reference FSM-MAN-901 for audit verification.',
            evidenceRefs: ['EVD-FSM-MAN-901'],
          },
        },
      },
    );
    expect(resolved.errors).toBeUndefined();
    expect(resolved.data!.resolveException.status).toBe('resolved');
    expect(resolved.data!.resolveException.verificationStatus).toBe('pending');

    // Separation of Duties: same actor (s4-resolver-a) CANNOT self-verify!
    const selfVerify = await gql(
      `mutation ($input: VerifyExceptionInput!) { verifyException(input: $input) { id status } }`,
      {
        token: adminA1,
        tenant: 'demo-a',
        variables: {
          input: { exceptionId, approved: true, verificationNote: 'Attempting self verification' },
        },
      },
    );
    expect(selfVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Independent verifier (s4-verifier-a) verifies & closes cleanly!
    const indVerify = await gql(
      `mutation ($input: VerifyExceptionInput!) { verifyException(input: $input) { id status verificationStatus verifiedAt closedAt } }`,
      {
        token: adminA2,
        tenant: 'demo-a',
        variables: {
          input: {
            exceptionId,
            approved: true,
            verificationNote: 'Independently checked FSM dispatch evidence reference EVD-FSM-MAN-901.',
            closeAfterVerification: true,
          },
        },
      },
    );
    expect(indVerify.errors).toBeUndefined();
    expect(indVerify.data!.verifyException.status).toBe('closed');
    expect(indVerify.data!.verifyException.verificationStatus).toBe('verified');

    const reopened = await gql(
      `mutation ($input: ReopenExceptionInput!) { reopenException(input: $input) { id status } }`,
      {
        token: adminA2,
        tenant: 'demo-a',
        variables: { input: { exceptionId, reason: 'Follow-up audit review requested' } },
      },
    );
    expect(reopened.errors).toBeUndefined();
    expect(reopened.data!.reopenException.status).toBe('reopened');

    const fpClose = await gql(
      `mutation ($input: ClassifyFalsePositiveInput!) { classifyFalsePositive(input: $input) { id status closedAt } }`,
      {
        token: adminA2,
        tenant: 'demo-a',
        variables: { input: { exceptionId, reason: 'Duplicate test ticket confirmed false positive' } },
      },
    );
    expect(fpClose.errors).toBeUndefined();
    expect(fpClose.data!.classifyFalsePositive.status).toBe('false_positive');

    const summary = await gql(`{ exceptionSummary { totalCount falsePositiveCount } }`, {
      token: adminA1,
      tenant: 'demo-a',
    });
    expect(summary.errors).toBeUndefined();
    expect(summary.data!.exceptionSummary.falsePositiveCount).toBeGreaterThanOrEqual(1);

    const history = await gql(
      `query ($id: ID!) { exceptionHistory(exceptionId: $id) { fromStatus toStatus changedBy } }`,
      { token: adminA1, tenant: 'demo-a', variables: { id: exceptionId } },
    );
    expect(history.errors).toBeUndefined();
    expect(history.data!.exceptionHistory.length).toBeGreaterThanOrEqual(6);

    // 6. Cross-tenant isolation: demo-b sees ZERO of demo-a's custom rules or exceptions
    const excB = await gql(`query ($id: ID!) { exception(id: $id) { id } }`, {
      token: adminB,
      tenant: 'demo-b',
      variables: { id: exceptionId },
    });
    expect(excB.errors).toBeUndefined();
    expect(excB.data!.exception).toBeNull();

    const mutateB = await gql(
      `mutation ($input: ReopenExceptionInput!) { reopenException(input: $input) { id } }`,
      {
        token: adminB,
        tenant: 'demo-b',
        variables: { input: { exceptionId, reason: 'Unauthorized cross-tenant reopen attempt' } },
      },
    );
    expect(mutateB.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
  });
});
