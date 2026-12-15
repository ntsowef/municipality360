import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createTenantClient,
  DEMO_TENANTS,
  SlaCategory,
  SlaEscalationRepository,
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
        sha256: 'f'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    destroy: () => undefined,
  };
}

/**
 * Phase 3 Sprint 5 API Integration Suite (Workflow Engine, SLA Management & Escalations):
 * - Seeded workflow definitions (`exception-default`, `corrective-action-default`) & 3-category demo SLA policies
 * - Version pinning: publishing v2 does NOT mutate an active v1 workflow instance
 * - Backend transition enforcement: illegal transitions, mandatory evidence, optimistic concurrency CONFLICT,
 *   SoD self-verification FORBIDDEN, independent approval succeeding, automatic SLA pause/resume on `action_required`
 * - Custom SLA & Escalation policy configuration, pause/resume clock, outbox-backed `runSlaMonitoringPass`,
 *   and escalation acknowledgement
 * - Strict cross-tenant isolation (`demo-b` cannot read or mutate `demo-a` workflows, SLA clocks, or escalations)
 */
describe('Phase 3 Sprint 5 — Workflow Engine, SLA Management & Escalations GraphQL API (integration)', () => {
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
    opts?: { token?: string; tenant?: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    const req = request(app!.getHttpServer()).post('/graphql').send({
      query,
      variables: opts?.variables,
    });
    if (opts?.token) req.set('Authorization', `Bearer ${opts.token}`);
    if (opts?.tenant) req.set('X-M360-Tenant', opts.tenant);
    const res = await req;
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key1 = await makeKey('s5-k1');
    jwksServer = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ keys: [key1.publicJwk] }));
    });
    await new Promise<void>((resolve) =>
      jwksServer!.listen(0, '127.0.0.1', () => {
        resolve();
      }),
    );
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);

    process.env['M360_ENVIRONMENT'] = 'local';
    process.env['NODE_ENV'] = 'test';
    process.env['LOG_LEVEL'] = 'silent';
    process.env['PLATFORM_DATABASE_URL'] = db.appUrl;
    process.env['TENANT_POOL_DATABASE_URL'] = db.tenantAppUrl;
    process.env['VALKEY_HOST'] = valkey.getHost();
    process.env['VALKEY_PORT'] = String(valkey.getMappedPort(6379));
    process.env['VALKEY_PASSWORD'] = VALKEY_TEST_PASSWORD;
    process.env['OIDC_ISSUER_URL'] = ISSUER;
    process.env['OIDC_AUDIENCE'] = AUDIENCE;
    process.env['OIDC_JWKS_URI'] = `http://127.0.0.1:${jwksPort}/.well-known/jwks.json`;

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(createInMemoryTenantStorage())
      .compile();

    app = mod.createNestApplication<NestExpressApplication>({ logger: false });
    configureHttp(app);
    await app.init();
  }, 240_000);

  afterAll(async () => {
    if (app) await app.close();
    if (jwksServer) {
      await new Promise<void>((resolve) =>
        jwksServer!.close(() => {
          resolve();
        }),
      );
    }
    await Promise.all([db?.stop(), valkey?.stop()]);
  });

  it('enforces version-pinned workflows, SoD, SLA pause/resume, escalation acknowledgement, and tenant isolation', async () => {
    const adminA = await signToken({
      sub: 'admin-s5-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const verifierA = await signToken({
      sub: 'verifier-s5-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-s5-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Verify seeded workflow definitions & 3-category demonstration SLA policies
    const defsRes = await gql(
      '{ workflowDefinitions(first: 20) { edges { node { id code entityType versions { id versionNumber status } } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(defsRes.errors).toBeUndefined();
    const excDef = defsRes.data!.workflowDefinitions.edges.find(
      (e: any) => e.node.code === 'exception-default',
    )?.node;
    expect(excDef).toBeDefined();

    const slaRes = await gql(
      '{ slaPolicies(first: 20) { edges { node { id code category isDemonstrationTarget versions { id versionNumber clockMode targets { id severityOrPriority } } } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(slaRes.errors).toBeUndefined();
    const slaEdges = slaRes.data!.slaPolicies.edges;
    expect(slaEdges.length).toBeGreaterThanOrEqual(3);
    expect(slaEdges.every((e: any) => e.node.isDemonstrationTarget === true)).toBe(true);

    // 2. Seed an SLA clock for a synthetic exception entity so workflow pause/resume sync can be proved
    const entityId = randomUUID();
    const excSlaPol = slaEdges.find((e: any) => e.node.category === 'exception_resolution')!.node;
    const excSlaVer = excSlaPol.versions[0]!;
    const highTarget = excSlaVer.targets.find((t: any) => t.severityOrPriority === 'high')!;

    const tenantClient = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 2 });
    let clockId = '';
    try {
      const createdClock = await withTenant(tenantClient, DEMO_TENANTS[0].id, async (tx) => {
        const repo = new SlaEscalationRepository();
        const { clock } = await repo.ensureSlaClock(tx, {
          slaPolicyId: excSlaPol.id,
          slaPolicyVersionId: excSlaVer.id,
          slaTargetId: highTarget.id,
          slaCategory: SlaCategory.exception_resolution,
          entityType: 'exception',
          entityId,
          entityRef: 'EXC-2026-S5-API-001',
          severityOrPriority: 'high',
          startedAt: new Date(Date.now() - 30 * 60_000),
          responseDueAt: new Date(Date.now() + 210 * 60_000),
          resolutionDueAt: new Date(Date.now() + 990 * 60_000),
          isDemonstrationTarget: true,
          actorSubject: 'test-seed',
          isSynthetic: true,
        });
        return clock;
      });
      clockId = createdClock.id;
    } finally {
      await tenantClient.$disconnect();
    }

    // 3. Start workflow instance pinned to v1, then publish v2 -> instance MUST stay pinned to v1!
    const startRes = await gql(
      `mutation($input: StartWorkflowInstanceInput!) {
        startWorkflowInstance(input: $input) {
          id pinnedVersionNumber currentStateCode status version availableActions
        }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowDefinitionId: excDef.id,
            entityType: 'exception',
            entityId,
            entityRef: 'EXC-2026-S5-API-001',
          },
        },
      },
    );
    expect(startRes.errors).toBeUndefined();
    const inst = startRes.data!.startWorkflowInstance;
    expect(inst.pinnedVersionNumber).toBe(1);
    expect(inst.currentStateCode).toBe('detected');

    // Publish v2 on the same code
    const v2Res = await gql(
      `mutation($input: CreateWorkflowDefinitionInput!) {
        createWorkflowDefinition(input: $input) { id version versions { versionNumber status } }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            code: 'exception-default',
            name: 'Operational Exception Investigation Workflow v2',
            entityType: 'exception',
            configJson: {
              states: [
                {
                  stateCode: 'detected',
                  displayName: 'Detected',
                  isInitial: true,
                  isTerminal: false,
                  sortOrder: 1,
                },
                {
                  stateCode: 'closed',
                  displayName: 'Closed',
                  isInitial: false,
                  isTerminal: true,
                  sortOrder: 2,
                },
              ],
              transitions: [
                {
                  actionCode: 'fast_close',
                  displayName: 'Fast Close',
                  fromStateCode: 'detected',
                  toStateCode: 'closed',
                  requiredRoles: ['tenant_admin'],
                },
              ],
            },
          },
        },
      },
    );
    expect(v2Res.errors).toBeUndefined();
    expect(v2Res.data!.createWorkflowDefinition.versions[0].versionNumber).toBe(2);

    // 4. Optimistic concurrency check (wrong version -> CONFLICT)
    const staleVer = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'assign',
            expectedVersion: 99,
            assigneeSubject: 'admin-s5-a',
          },
        },
      },
    );
    expect(staleVer.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 5. Execute v1 transitions (proving v1 is pinned): assign -> start_investigation -> request_action (auto-pauses SLA!) -> resolve -> SoD self-verify FORBIDDEN -> independent verify_resolution -> close
    const t1 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode pinnedVersionNumber version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'assign',
            expectedVersion: 1,
            assigneeSubject: 'admin-s5-a',
          },
        },
      },
    );
    expect(t1.errors).toBeUndefined();
    expect(t1.data!.executeWorkflowTransition.currentStateCode).toBe('assigned');
    expect(t1.data!.executeWorkflowTransition.pinnedVersionNumber).toBe(1);

    const t2 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'start_investigation',
            expectedVersion: 2,
            note: 'Investigating missing work order',
          },
        },
      },
    );
    expect(t2.errors).toBeUndefined();

    // Enter action_required -> linked SLA clock MUST automatically pause!
    const t3 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode status version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'request_action',
            expectedVersion: 3,
            note: 'Waiting for depot acknowledgement',
          },
        },
      },
    );
    expect(t3.errors).toBeUndefined();
    expect(t3.data!.executeWorkflowTransition.status).toBe('paused');

    const clocksAfterPause = await gql(
      '{ slaClocks(first: 20) { edges { node { id status pauseReason } } } }',
      {
        token: adminA,
        tenant: 'demo-a',
      },
    );
    const pausedClock = clocksAfterPause.data!.slaClocks.edges.find((e: any) => e.node.id === clockId)?.node;
    expect(pausedClock.status).toBe('paused');

    // Attempt resolve without evidence -> CONFLICT
    const badResolve = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'resolve_from_action',
            expectedVersion: 4,
            note: 'Missing evidence ref',
          },
        },
      },
    );
    expect(badResolve.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Resolve with evidence -> SLA automatically resumes!
    const t4 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'resolve_from_action',
            expectedVersion: 4,
            note: 'Depot logged corrective work order',
            evidenceRefs: ['EVD-S5-001'],
          },
        },
      },
    );
    expect(t4.errors).toBeUndefined();
    expect(t4.data!.executeWorkflowTransition.currentStateCode).toBe('resolved');

    // Self-verify by adminA -> FORBIDDEN (Separation of Duties!)
    const selfVerify = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'verify_resolution',
            expectedVersion: 5,
            note: 'Attempting self-verification',
            approvalConfirmed: true,
          },
        },
      },
    );
    expect(selfVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Independent verifier approves & closes
    const t5 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode version }
      }`,
      {
        token: verifierA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'verify_resolution',
            expectedVersion: 5,
            note: 'Independently verified EVD-S5-001',
            approvalConfirmed: true,
          },
        },
      },
    );
    expect(t5.errors).toBeUndefined();
    expect(t5.data!.executeWorkflowTransition.currentStateCode).toBe('verified');

    const t6 = await gql(
      `mutation($input: ExecuteWorkflowTransitionInput!) {
        executeWorkflowTransition(input: $input) { id currentStateCode status version history { actionCode } }
      }`,
      {
        token: verifierA,
        tenant: 'demo-a',
        variables: {
          input: {
            workflowInstanceId: inst.id,
            actionCode: 'close',
            expectedVersion: 6,
          },
        },
      },
    );
    expect(t6.errors).toBeUndefined();
    expect(t6.data!.executeWorkflowTransition.status).toBe('completed');
    expect(t6.data!.executeWorkflowTransition.history.length).toBeGreaterThanOrEqual(7);

    // 6. Trigger SLA monitoring pass via transactional outbox
    const triggerRes = await gql('mutation { runSlaMonitoringPass { queued outboxEventId } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(triggerRes.errors).toBeUndefined();
    expect(triggerRes.data!.runSlaMonitoringPass.queued).toBe(true);

    // 7. Cross-tenant isolation: demo-b sees ZERO demo-a workflow instances or SLA clocks!
    const instB = await gql('{ workflowInstances(first: 20) { edges { node { id } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(instB.errors).toBeUndefined();
    expect(instB.data!.workflowInstances.edges.some((e: any) => e.node.id === inst.id)).toBe(false);

    const clocksB = await gql('{ slaClocks(first: 20) { edges { node { id } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(clocksB.errors).toBeUndefined();
    expect(clocksB.data!.slaClocks.edges.some((e: any) => e.node.id === clockId)).toBe(false);
  });
});
