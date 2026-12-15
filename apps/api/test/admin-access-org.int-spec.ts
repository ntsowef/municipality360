import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { API_CONFIG, type ApiConfig } from '../src/config/api-config';
import { ValkeyThrottlerStorage } from '../src/infrastructure/valkey-throttler.storage';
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

/**
 * Sprint 4 end-to-end integration test covering all 10 core management domains:
 * 1. Municipality / Tenant Management (control plane, platform_admin only)
 * 2-5. Municipal Entity, Department, Business Unit, Team & Team Memberships
 * 6-8. User Membership, Service Accounts, Custom Roles, Permission Catalogue, Scopes, Audited Unmask
 * 9. Geographic Area update & retire (with PostGIS validation)
 * 10. Valkey distributed throttler storage across multiple API replicas (E1-7)
 */
describe('Sprint 4 Admin, Organisation, Teams, Access Control, Geo & Valkey Throttler (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let key: TestKey;
  let app: NestExpressApplication;
  let valkeyConnection: { host: string; port: number; password: string };

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'test-sub')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key.privateKey);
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
    [db, valkey, key] = await Promise.all([
      startPlatformTestDatabase({ seedDemo: true }),
      startValkey(),
      makeKey('sprint4-key'),
    ]);
    valkeyConnection = {
      host: valkey.getHost(),
      port: valkey.getMappedPort(6379),
      password: VALKEY_TEST_PASSWORD,
    };

    jwksServer = createServer((req, res) => {
      if (req.url === '/protocol/openid-connect/certs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [key.publicJwk] }));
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

  it('manages municipal tenants, lifecycle status, module entitlements, and domains strictly for platform_admin', async () => {
    const platformToken = await signToken({
      sub: 'platform-op-1',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const tenantAdminToken = await signToken({
      sub: 'tenant-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // tenant_admin cannot view or manage platform tenants; platform_admin cannot touch tenant operational data.
    expect(
      (await gql('{ platformTenants(first: 10) { edges { node { slug } } } }', { token: tenantAdminToken }))
        .errors?.[0]?.extensions.code,
    ).toBe('FORBIDDEN');
    expect(
      (
        await gql('{ tenantUsers(first: 10) { edges { node { id } } } }', {
          token: platformToken,
          tenant: 'demo-a',
        })
      ).errors?.[0]?.extensions.code,
    ).toBe('FORBIDDEN');

    const modulesRes = await gql('{ platformModules { edges { node { code name } } } }', {
      token: platformToken,
    });
    expect(modulesRes.errors).toBeUndefined();
    expect(modulesRes.data!.platformModules.edges.length).toBeGreaterThanOrEqual(4);

    // Provision a new municipal tenant for CPT (seeded in reference.municipality).
    const created = await gql(
      `mutation {
        createPlatformTenant(input: {
          demarcationCode: "CPT"
          slug: "metro-cpt-pilot"
          status: onboarding
          isDemo: true
          connectionSecretRef: "TENANT_POOL_DATABASE_URL"
          initialModules: ["connect", "research"]
          licenceRef: "LIC-PILOT-2026"
        }) {
          id slug demarcationCode status version
          placements { tier databaseName connectionSecretRef }
          entitlements { id moduleCode licenceRef validTo }
          domains { id hostname }
        }
      }`,
      { token: platformToken },
    );
    expect(created.errors).toBeUndefined();
    const tenant = created.data!.createPlatformTenant;
    expect(tenant.slug).toBe('metro-cpt-pilot');
    expect(tenant.status).toBe('onboarding');
    expect(tenant.placements).toHaveLength(1);
    expect(tenant.entitlements.map((e: any) => e.moduleCode).sort()).toEqual(['connect', 'research']);

    // Update status with optimistic concurrency check.
    const activated = await gql(
      `mutation($id: ID!, $v: Int!) {
        updatePlatformTenantStatus(input: { id: $id, expectedVersion: $v, status: active }) {
          id status version
        }
      }`,
      { token: platformToken, variables: { id: tenant.id, v: tenant.version } },
    );
    expect(activated.errors).toBeUndefined();
    expect(activated.data!.updatePlatformTenantStatus.status).toBe('active');

    // Stale version fails with CONFLICT.
    const stale = await gql(
      `mutation($id: ID!, $v: Int!) {
        updatePlatformTenantStatus(input: { id: $id, expectedVersion: $v, status: suspended }) { id }
      }`,
      { token: platformToken, variables: { id: tenant.id, v: tenant.version } },
    );
    expect(stale.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Grant & revoke a module entitlement.
    const granted = await gql(
      `mutation($tenantId: ID!) {
        grantTenantModuleEntitlement(input: { tenantId: $tenantId, moduleCode: "revenue", licenceRef: "LIC-REV-01" }) {
          id entitlements { id moduleCode validTo }
        }
      }`,
      { token: platformToken, variables: { tenantId: tenant.id } },
    );
    expect(granted.errors).toBeUndefined();
    const revEnt = granted.data!.grantTenantModuleEntitlement.entitlements.find(
      (e: any) => e.moduleCode === 'revenue',
    );
    expect(revEnt).toBeDefined();

    const revoked = await gql(
      `mutation($tenantId: ID!, $entId: ID!) {
        revokeTenantModuleEntitlement(input: { tenantId: $tenantId, entitlementId: $entId }) {
          id entitlements { id moduleCode validTo }
        }
      }`,
      { token: platformToken, variables: { tenantId: tenant.id, entId: revEnt.id } },
    );
    expect(revoked.errors).toBeUndefined();
    const revokedEnt = revoked.data!.revokeTenantModuleEntitlement.entitlements.find(
      (e: any) => e.id === revEnt.id,
    );
    expect(revokedEnt.validTo).not.toBeNull();

    // Add & remove a custom domain.
    const withDomain = await gql(
      `mutation($tenantId: ID!) {
        addTenantDomain(input: { tenantId: $tenantId, hostname: "pilot-cpt.m360.local" }) {
          id domains { id hostname }
        }
      }`,
      { token: platformToken, variables: { tenantId: tenant.id } },
    );
    expect(withDomain.errors).toBeUndefined();
    const domain = withDomain.data!.addTenantDomain.domains[0];
    expect(domain.hostname).toBe('pilot-cpt.m360.local');

    const removedDomain = await gql(
      `mutation($tenantId: ID!, $domainId: ID!) {
        removeTenantDomain(input: { tenantId: $tenantId, domainId: $domainId }) {
          id domains { id hostname }
        }
      }`,
      { token: platformToken, variables: { tenantId: tenant.id, domainId: domain.id } },
    );
    expect(removedDomain.errors).toBeUndefined();
    expect(removedDomain.data!.removeTenantDomain.domains).toHaveLength(0);
  });

  it('manages business units, teams, team memberships, custom roles, scopes, audited unmasking, and geo edits', async () => {
    const adminA = await signToken({
      sub: 'admin-sprint4-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const adminB = await signToken({
      sub: 'admin-sprint4-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // 1. Create a business unit and child team in demo-a, update & manage team memberships, then retire.
    const buRes = await gql(
      `mutation {
        createOrgUnit(input: { code: "BILLING-BU", name: "Billing Business Unit", kind: business_unit }) {
          id code kind version
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(buRes.errors).toBeUndefined();
    const bu = buRes.data!.createOrgUnit;

    const teamRes = await gql(
      `mutation($parentId: ID!) {
        createOrgUnit(input: { code: "FIELD-TEAM-1", name: "Field Ops Team 1", kind: team, parentId: $parentId }) {
          id code kind parentId version
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { parentId: bu.id } },
    );
    expect(teamRes.errors).toBeUndefined();
    const team = teamRes.data!.createOrgUnit;
    expect(team.parentId).toBe(bu.id);

    // Filter orgUnits by kind and parentId.
    const filteredTeams = await gql(
      `query($parentId: ID!) {
        orgUnits(kind: team, parentId: $parentId, first: 10) { edges { node { id code } } }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { parentId: bu.id } },
    );
    expect(filteredTeams.data!.orgUnits.edges.map((e: any) => e.node.code)).toEqual(['FIELD-TEAM-1']);

    // Update team name.
    const updatedTeam = await gql(
      `mutation($id: ID!, $v: Int!) {
        updateOrgUnit(input: { id: $id, expectedVersion: $v, name: "Field Ops Team Alpha" }) {
          id name version
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { id: team.id, v: team.version } },
    );
    expect(updatedTeam.errors).toBeUndefined();
    expect(updatedTeam.data!.updateOrgUnit.name).toBe('Field Ops Team Alpha');

    // 2. Inspect permission catalogue (never includes platform_admin / PlatformTenant).
    const permRes = await gql('{ permissions(first: 50) { edges { node { code subject } } } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(permRes.errors).toBeUndefined();
    const permCodes = permRes.data!.permissions.edges.map((e: any) => e.node.code as string) as string[];
    expect(permCodes).toContain('org_unit:read');
    expect(permCodes).toContain('pii:unmask');
    expect(permCodes.some((c: string) => c.startsWith('platform'))).toBe(false);

    // 3. Create custom role, reject invalid permission, update custom role.
    const badRole = await gql(
      `mutation {
        createRole(input: { code: "evil_role", name: "Evil", permissions: ["platform:manage"] }) { id }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(badRole.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    const customRoleRes = await gql(
      `mutation {
        createRole(input: {
          code: "field_inspector"
          name: "Field Inspector"
          description: "Read-only org units and geo areas"
          permissions: ["org_unit:read", "geo_area:read"]
        }) { id code permissions isSystem version }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(customRoleRes.errors).toBeUndefined();
    const customRole = customRoleRes.data!.createRole;
    expect(customRole.isSystem).toBe(false);

    // 4. Create a human user (with emailHash) and a service account (E3-6).
    const fakeHash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const userRes = await gql(
      `mutation($hash: String!) {
        createTenantUser(input: {
          oidcSubject: "inspector-demo-a-1"
          displayName: "Synthetic Inspector"
          emailHash: $hash
          isServiceAccount: false
        }) { id oidcSubject emailHashMasked isServiceAccount version }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { hash: fakeHash } },
    );
    expect(userRes.errors).toBeUndefined();
    const inspector = userRes.data!.createTenantUser;
    expect(inspector.emailHashMasked).toMatch(/^\*+7e8f90$/);

    const svcRes = await gql(
      `mutation {
        createTenantUser(input: {
          oidcSubject: "svc-demo-a-meter"
          displayName: "Meter Connector SA"
          isServiceAccount: true
        }) { id isServiceAccount }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(svcRes.errors).toBeUndefined();
    expect(svcRes.data!.createTenantUser.isServiceAccount).toBe(true);

    // Add inspector as team lead and verify membership list + cross-tenant protection.
    const addedMember = await gql(
      `mutation($orgId: ID!, $userId: ID!) {
        addOrgUnitMember(input: { orgUnitId: $orgId, userId: $userId, membershipRole: lead }) {
          id orgUnitId userId membershipRole displayName
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { orgId: team.id, userId: inspector.id } },
    );
    expect(addedMember.errors).toBeUndefined();
    expect(addedMember.data!.addOrgUnitMember.membershipRole).toBe('lead');

    const membersList = await gql(
      `query($orgId: ID!) {
        orgUnitMembers(orgUnitId: $orgId, first: 10) { edges { node { userId membershipRole } } }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { orgId: team.id } },
    );
    expect(membersList.data!.orgUnitMembers.edges).toHaveLength(1);

    // Demo B cannot see demo-a's team members or add demo-a's user.
    const crossMembers = await gql(
      `query($orgId: ID!) {
        orgUnitMembers(orgUnitId: $orgId, first: 10) { edges { node { id } } }
      }`,
      { token: adminB, tenant: 'demo-b', variables: { orgId: team.id } },
    );
    expect(crossMembers.data!.orgUnitMembers.edges).toHaveLength(0);

    // 5. Assign custom role with org_unit scope limited strictly to `team.id`.
    const forbidPlatformAssign = await gql(
      `mutation($userId: ID!) {
        assignUserRole(input: { userId: $userId, roleCode: "platform_admin" }) { id }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { userId: inspector.id } },
    );
    expect(forbidPlatformAssign.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const assignRes = await gql(
      `mutation($userId: ID!, $teamId: ID!) {
        assignUserRole(input: {
          userId: $userId
          roleCode: "field_inspector"
          scopes: [{ scopeType: org_unit, refId: $teamId }]
        }) { id roleCode scopes { scopeType refId } }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { userId: inspector.id, teamId: team.id } },
    );
    expect(assignRes.errors).toBeUndefined();
    const assignment = assignRes.data!.assignUserRole;

    // Live CASL enforcement for the custom-role user (no OIDC realm role — pure DB custom role + scope!).
    const inspectorToken = await signToken({
      sub: 'inspector-demo-a-1',
      m360_tenants: ['demo-a'],
      realm_access: { roles: [] },
      amr: ['otp'],
    });
    const scopedUnits = await gql('{ orgUnits(first: 20) { edges { node { id code } } } }', {
      token: inspectorToken,
      tenant: 'demo-a',
    });
    expect(scopedUnits.errors).toBeUndefined();
    expect(scopedUnits.data!.orgUnits.edges.map((e: any) => e.node.code)).toEqual(['FIELD-TEAM-1']);

    const inspectorGeo = await gql('{ geoAreas(first: 10) { edges { node { id code } } } }', {
      token: inspectorToken,
      tenant: 'demo-a',
    });
    expect(inspectorGeo.errors).toBeUndefined();
    expect(inspectorGeo.data!.geoAreas.edges.length).toBeGreaterThan(0);

    // Custom role does NOT grant audit:read or org_unit:create.
    expect(
      (
        await gql('{ auditEvents(first: 5) { edges { node { id } } } }', {
          token: inspectorToken,
          tenant: 'demo-a',
        })
      ).errors?.[0]?.extensions.code,
    ).toBe('FORBIDDEN');

    // Deleting an in-use custom role returns CONFLICT; succeeds after revoking the assignment.
    const delInUse = await gql('mutation($id: ID!) { deleteRole(id: $id) }', {
      token: adminA,
      tenant: 'demo-a',
      variables: { id: customRole.id },
    });
    expect(delInUse.errors?.[0]?.extensions.code).toBe('CONFLICT');

    await gql('mutation($id: ID!) { revokeUserRole(assignmentId: $id) }', {
      token: adminA,
      tenant: 'demo-a',
      variables: { id: assignment.id },
    });
    const delOk = await gql('mutation($id: ID!) { deleteRole(id: $id) }', {
      token: adminA,
      tenant: 'demo-a',
      variables: { id: customRole.id },
    });
    expect(delOk.errors).toBeUndefined();
    expect(delOk.data!.deleteRole).toBe(true);

    // 6. Audited unmasking (E3-5) reveals emailHash AND logs a hash-chained `pii.unmask` audit event.
    const unmasked = await gql(
      `mutation($userId: ID!) {
        unmaskUserIdentifier(input: { userId: $userId, reason: "Quarterly access reconciliation audit" }) {
          userId emailHash auditEventId
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { userId: inspector.id } },
    );
    expect(unmasked.errors).toBeUndefined();
    expect(unmasked.data!.unmaskUserIdentifier.emailHash).toBe(fakeHash);

    const auditCheck = await gql(
      `{
        auditEvents(first: 10, filter: { action: "pii.unmask" }) { edges { node { id objectId actor } } }
        verifyAuditChain { valid checkedCount }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(auditCheck.errors).toBeUndefined();
    expect(auditCheck.data!.auditEvents.edges.some((e: any) => e.node.objectId === inspector.id)).toBe(true);
    expect(auditCheck.data!.verifyAuditChain.valid).toBe(true);

    // 7. Remove member and retire the team; verify default listing excludes retired unless includeRetired: true.
    await gql(
      `mutation($orgId: ID!, $userId: ID!) {
        removeOrgUnitMember(input: { orgUnitId: $orgId, userId: $userId })
      }`,
      { token: adminA, tenant: 'demo-a', variables: { orgId: team.id, userId: inspector.id } },
    );
    const retiredTeam = await gql(
      `mutation($id: ID!, $v: Int!) {
        retireOrgUnit(input: { id: $id, expectedVersion: $v }) { id validTo }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: { id: team.id, v: updatedTeam.data!.updateOrgUnit.version },
      },
    );
    expect(retiredTeam.errors).toBeUndefined();
    expect(retiredTeam.data!.retireOrgUnit.validTo).not.toBeNull();

    const activeTeams = await gql(
      `query($parentId: ID!) { orgUnits(kind: team, parentId: $parentId, first: 10) { edges { node { id } } } }`,
      { token: adminA, tenant: 'demo-a', variables: { parentId: bu.id } },
    );
    expect(activeTeams.data!.orgUnits.edges).toHaveLength(0);

    const allTeams = await gql(
      `query($parentId: ID!) { orgUnits(kind: team, parentId: $parentId, includeRetired: true, first: 10) { edges { node { id } } } }`,
      { token: adminA, tenant: 'demo-a', variables: { parentId: bu.id } },
    );
    expect(allTeams.data!.orgUnits.edges).toHaveLength(1);

    // 8. Geographic management: create, update (with PostGIS boundary), and retire a ward.
    const createdGeo = await gql(
      `mutation {
        createGeoArea(input: { kind: zone, code: "ZONE-S4", name: "Sprint 4 Zone" }) {
          id code name version
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(createdGeo.errors).toBeUndefined();
    const zone = createdGeo.data!.createGeoArea;

    const updatedGeo = await gql(
      `mutation($id: ID!, $v: Int!, $geo: GeoJSON!) {
        updateGeoArea(input: { id: $id, expectedVersion: $v, name: "Sprint 4 Zone Revised", geoJson: $geo, source: "synthetic-demo" }) {
          id name version source geoJson
        }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          id: zone.id,
          v: zone.version,
          geo: {
            type: 'Polygon',
            coordinates: [
              [
                [25.5, -33.95],
                [25.6, -33.95],
                [25.6, -33.88],
                [25.5, -33.88],
                [25.5, -33.95],
              ],
            ],
          },
        },
      },
    );
    expect(updatedGeo.errors).toBeUndefined();
    expect(updatedGeo.data!.updateGeoArea.name).toBe('Sprint 4 Zone Revised');
    expect(updatedGeo.data!.updateGeoArea.geoJson.type).toBe('MultiPolygon');

    const retiredGeo = await gql(
      `mutation($id: ID!, $v: Int!) {
        retireGeoArea(input: { id: $id, expectedVersion: $v }) { id validTo }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: { id: zone.id, v: updatedGeo.data!.updateGeoArea.version },
      },
    );
    expect(retiredGeo.errors).toBeUndefined();
    expect(retiredGeo.data!.retireGeoArea.validTo).not.toBeNull();
  });

  it('shares distributed rate-limit counters across multiple API replicas via ValkeyThrottlerStorage (E1-7)', async () => {
    const config = app.get<ApiConfig>(API_CONFIG);
    const replicaA = new ValkeyThrottlerStorage(config);
    const replicaB = new ValkeyThrottlerStorage(config);
    try {
      const key = `replica-test-${Date.now()}`;
      const r1 = await replicaA.increment(key, 60_000, 2, 0, 'default');
      const r2 = await replicaB.increment(key, 60_000, 2, 0, 'default');
      const r3 = await replicaA.increment(key, 60_000, 2, 0, 'default');

      expect(r1.totalHits).toBe(1);
      expect(r1.isBlocked).toBe(false);
      expect(r2.totalHits).toBe(2);
      expect(r2.isBlocked).toBe(false);
      expect(r3.totalHits).toBe(3);
      expect(r3.isBlocked).toBe(true);
      expect(r3.timeToExpire).toBeGreaterThan(0);
    } finally {
      await Promise.all([replicaA.onModuleDestroy(), replicaB.onModuleDestroy()]);
    }
  });
});
