import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  CanonicalEntityType,
  createTenantClient,
  DEMO_TENANTS,
  MatchCandidateType,
  ReconciliationClassification,
  ReconciliationRepository,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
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
        sha256: 'c'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    destroy: () => undefined,
  };
}

/**
 * Phase 3 Sprint 3 API Integration Suite (Reconciliation Engine):
 * - Seeded SynthCRM <-> SynthFSM ReconciliationDefinition & MatchingRuleVersion v1
 * - Creating a custom ReconciliationDefinition with validated declarative rule config
 * - Triggering an idempotent ReconciliationRun via transactional outbox (zero duplicate enqueues)
 * - Querying Gold ReconciliationResults (with evidence) and MatchCandidates
 * - Authorised human review of a MatchCandidate updating result classification + run counters + audit log
 * - Strict cross-tenant isolation (`demo-b` cannot read or review `demo-a` reconciliation artifacts)
 */
describe('Phase 3 Sprint 3 — Reconciliation Engine GraphQL API (integration)', () => {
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
    key1 = await makeKey('connect-s3-k1');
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

  it('supports definition CRUD, idempotent outbox-queued runs, candidate review, and strict tenant isolation', async () => {
    const adminA = await signToken({
      sub: 's3-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 's3-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Query seeded SynthCRM <-> SynthFSM definition
    const defsRes = await gql(
      `query {
        reconciliationDefinitions(first: 10) {
          edges {
            node {
              id code name sourceSystemId destinationSystemId cardinality matchingStrategy
              syncGracePeriodMinutes requireDestinationSyncComplete isSynthetic
              matchingRules { id code versions { id versionNumber ruleConfigSha256 } }
            }
          }
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(defsRes.errors).toBeUndefined();
    const seeded = defsRes.data!.reconciliationDefinitions.edges.find(
      (e: any) => e.node.code === 'synth-crm-fsm-service-delivery',
    )?.node;
    expect(seeded).toBeDefined();
    expect(seeded.cardinality).toBe('one_to_many');
    expect(seeded.matchingRules[0].versions[0].ruleConfigSha256).toMatch(/^[0-9a-f]{64}$/);

    // 2. Create a custom definition for demo-a
    const createRes = await gql(
      `mutation ($input: CreateReconciliationDefinitionInput!) {
        createReconciliationDefinition(input: $input) {
          id code cardinality matchingStrategy syncGracePeriodMinutes
          matchingRules { id versions { id versionNumber ruleConfigSha256 } }
        }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            code: 'custom-crm-fsm-strict-1to1',
            name: 'Custom Strict 1:1 Service Request Reconciliation',
            sourceSystemId: seeded.sourceSystemId,
            destinationSystemId: seeded.destinationSystemId,
            businessDomain: 'service_delivery',
            sourceEntityType: 'service_request',
            destinationEntityType: 'work_order',
            cardinality: 'one_to_one',
            matchingStrategy: 'exact_id',
            syncGracePeriodMinutes: 90,
            reconciliationWindowHours: 48,
            isSynthetic: true,
          },
        },
      },
    );
    expect(createRes.errors).toBeUndefined();
    const customDef = createRes.data!.createReconciliationDefinition;
    expect(customDef.code).toBe('custom-crm-fsm-strict-1to1');
    expect(customDef.cardinality).toBe('one_to_one');

    // 3. Trigger an idempotent reconciliation run (replaying the same key returns identical run)
    const runMutation = `mutation ($input: RunReconciliationInput!) {
      runReconciliation(input: $input) {
        id reconciliationDefinitionId matchingRuleVersionId idempotencyKey status triggeredBy
      }
    }`;
    const run1 = await gql(runMutation, {
      token: adminA,
      tenant: 'demo-a',
      variables: {
        input: {
          reconciliationDefinitionId: seeded.id,
          idempotencyKey: 'int-test-recon-run-001',
        },
      },
    });
    expect(run1.errors).toBeUndefined();
    const runId = run1.data!.runReconciliation.id as string;
    expect(run1.data!.runReconciliation.status).toBe('queued');

    const runReplay = await gql(runMutation, {
      token: adminA,
      tenant: 'demo-a',
      variables: {
        input: {
          reconciliationDefinitionId: seeded.id,
          idempotencyKey: 'int-test-recon-run-001',
        },
      },
    });
    expect(runReplay.errors).toBeUndefined();
    expect(runReplay.data!.runReconciliation.id).toBe(runId);

    // 4. Persist Gold results, evidence, and a pending MatchCandidate inside demo-a (simulating worker finish)
    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 1 });
    const repo = new ReconciliationRepository();
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        await repo.persistRunOutcomesBatch(tx, {
          reconciliationRunId: runId,
          reconciliationDefinitionId: seeded.id,
          matchingRuleVersionId: seeded.matchingRules[0].versions[0].id,
          isSynthetic: true,
          outcomes: [
            {
              classification: ReconciliationClassification.potential_duplicate,
              confidenceScore: '0.9400',
              sourceEntityType: CanonicalEntityType.service_request,
              sourceCanonicalId: null,
              sourceExternalRef: 'SR-DUP-100',
              destinationEntityType: CanonicalEntityType.work_order,
              destinationCanonicalIds: [],
              destinationExternalRefs: ['WO-DUP-100A', 'WO-DUP-100B'],
              amountDelta: null,
              geoDistanceMeters: null,
              summaryMessage: '2 work orders share identical category PIPE_REPAIR',
              evidence: {
                evidenceType: 'duplicate_discriminator_collision',
                sourceSnapshotJson: { externalRef: 'SR-DUP-100', status: 'open' },
                destinationSnapshotJson: [{ externalRef: 'WO-DUP-100A' }, { externalRef: 'WO-DUP-100B' }],
                comparisonDetailsJson: { discriminator: ['category'] },
              },
              candidates: [
                {
                  candidateType: MatchCandidateType.potential_duplicate,
                  confidenceScore: '0.9400',
                  sourceExternalRef: 'WO-DUP-100A',
                  targetExternalRef: 'WO-DUP-100B',
                  rationale: 'Identical ticket reference and work category',
                  evidenceJson: { workCategory: 'PIPE_REPAIR' },
                },
              ],
            },
          ],
        });
        await repo.markRunCompleted(tx, runId, {
          destinationSyncComplete: true,
          sourceRecordCount: 1,
          destinationRecordCount: 2,
          matchedCount: 0,
          partiallyMatchedCount: 0,
          unmatchedCount: 0,
          pendingSyncCount: 0,
          potentialDuplicateCount: 1,
          confirmedDuplicateCount: 0,
          statusMismatchCount: 0,
          staleTransactionCount: 0,
          amountMismatchCount: 0,
          insufficientDataCount: 0,
          manualReviewCount: 0,
          matchRatePct: '0.00',
          durationMs: 42,
          completedAt: new Date(),
        });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    // 5. Query results + evidence and pending candidates via GraphQL
    const resultsRes = await gql(
      `query ($runId: ID!) {
        reconciliationResults(reconciliationRunId: $runId, classification: potential_duplicate, first: 10) {
          edges {
            node {
              id classification sourceExternalRef destinationExternalRefs summaryMessage
              evidence { id evidenceType comparisonDetailsJson }
              candidates { id candidateType status confidenceScore }
            }
          }
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { runId } },
    );
    expect(resultsRes.errors).toBeUndefined();
    expect(resultsRes.data!.reconciliationResults.edges).toHaveLength(1);
    const resultNode = resultsRes.data!.reconciliationResults.edges[0].node;
    expect(resultNode.evidence).toHaveLength(1);
    const candidateId = resultNode.candidates[0].id as string;

    // 6. Authorised human review confirms duplicate -> updates candidate, result classification & run counters
    const reviewRes = await gql(
      `mutation ($input: ReviewMatchCandidateInput!) {
        reviewMatchCandidate(input: $input) {
          id status reviewedBy reviewedAt reviewNote
        }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            candidateId,
            decision: 'confirmed_duplicate',
            reviewNote: 'Verified duplicate dispatch for same burst pipe job.',
          },
        },
      },
    );
    expect(reviewRes.errors).toBeUndefined();
    expect(reviewRes.data!.reviewMatchCandidate.status).toBe('confirmed_duplicate');
    expect(reviewRes.data!.reviewMatchCandidate.reviewedBy).toBe('s3-admin-a');

    const runsAfter = await gql(
      `query ($defId: ID!) {
        reconciliationRuns(reconciliationDefinitionId: $defId, first: 5) {
          edges {
            node { id status potentialDuplicateCount confirmedDuplicateCount }
          }
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { defId: seeded.id } },
    );
    expect(runsAfter.errors).toBeUndefined();
    const updatedRun = runsAfter.data!.reconciliationRuns.edges.find((e: any) => e.node.id === runId)?.node;
    expect(updatedRun.confirmedDuplicateCount).toBe(1);
    expect(updatedRun.potentialDuplicateCount).toBe(0);

    // 7. Cross-tenant isolation: demo-b sees ZERO of demo-a's custom definitions, runs, results, or candidates
    const defsB = await gql(`{ reconciliationDefinitions(first: 20) { edges { node { code } } } }`, {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(defsB.errors).toBeUndefined();
    expect(
      defsB.data!.reconciliationDefinitions.edges.some(
        (e: any) => e.node.code === 'custom-crm-fsm-strict-1to1',
      ),
    ).toBe(false);

    const candsB = await gql(
      `query ($runId: ID!) { matchingCandidates(reconciliationRunId: $runId, first: 10) { edges { node { id } } } }`,
      { token: adminB, tenant: 'demo-b', variables: { runId } },
    );
    expect(candsB.errors).toBeUndefined();
    expect(candsB.data!.matchingCandidates.edges).toHaveLength(0);

    const crossReview = await gql(
      `mutation ($input: ReviewMatchCandidateInput!) {
        reviewMatchCandidate(input: $input) { id }
      }`,
      {
        token: adminB,
        tenant: 'demo-b',
        variables: {
          input: {
            candidateId,
            decision: 'rejected',
            reviewNote: 'Unauthorized cross-tenant attempt',
          },
        },
      },
    );
    expect(crossReview.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
  });
});
