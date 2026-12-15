import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuditRepository,
  createTenantClient,
  DEMO_TENANTS,
  DocumentCategory,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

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
 * Phase 5 — Sprint 4 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - Independent `governance` module & `governance.audit_evidence_pack` feature entitlement gating
 * - Portfolio of Evidence lifecycle composing over Phase 1 `tenant.document` S3 metadata
 * - Explicit distinction between `missing_evidence` vs reviewed `inadequate_evidence` + item supersession
 * - Dual-layer maker-checker SoD (`verifyEvidence`, `reconcilePerformanceEvidence`, `approveGovernanceReportSnapshot`)
 *   with security event logging on violations
 * - Performance verification reconciliation raising deduplicated non-punitive Phase 3 `tenant.exception`
 *   review indicators (0 duplicates on replay, `indicatorOnly: true`, C4 & C10 disclaimers)
 * - Immutable versioned `GovernanceReportSnapshot` (draft -> approved -> superseded on v2)
 * - Forced-RLS cross-tenant isolation (`demo-b` sees 0 rows across all 5 Sprint 4 tables) & SHA-256 audit chain
 */
describe('Phase 5 Sprint 4 — M360 Governance Portfolio of Evidence, Verification & Report Snapshots (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let key: TestKey;
  let app: NestExpressApplication;

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'gov-s4-sub')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key.privateKey);
  }

  async function gql(
    query: string,
    opts: { token: string; tenant?: string; idempotencyKey?: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer())
      .post('/graphql')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({ query, variables: opts.variables });
    if (opts.tenant) req = req.set('X-M360-Tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('Idempotency-Key', opts.idempotencyKey);
    const res = await req;
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key = await makeKey('gov-s4-key');
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [key.publicJwk] }));
    });
    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      M360_ENVIRONMENT: 'local',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      RATE_LIMIT_PER_MINUTE: '1000',
      OIDC_ISSUER_URL: ISSUER,
      OIDC_AUDIENCE: AUDIENCE,
      OIDC_JWKS_URI: `http://127.0.0.1:${jwksPort}/certs`,
    });

    const modRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modRef.createNestApplication<NestExpressApplication>();
    configureHttp(app);
    await app.init();
  }, 240_000);

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => {
      jwksServer.close(() => {
        resolve();
      });
    });
    await Promise.all([db.stop(), valkey.stop()]);
  }, 60_000);

  it('enforces independent governance module and governance.audit_evidence_pack feature gating', async () => {
    const adminB = await signToken({
      sub: 'gov-s4-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // demo-b is not licensed for M360 Governance -> FORBIDDEN
    const deniedTenant = await gql(
      '{ evidencePortfolios(first: 5) { edges { node { id portfolioRef } } } }',
      { token: adminB, tenant: 'demo-b' },
    );
    expect(deniedTenant.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const platformAdmin = await signToken({
      sub: 'gov-s4-plat',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminA = await signToken({
      sub: 'gov-s4-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Disable governance.audit_evidence_pack on demo-a -> Sprint 4 blocked, Sprint 1/3 still allowed
    const disableRes = await gql(
      `mutation($tenantId: ID!) {
         setTenantFeatureEntitlement(input: {
           tenantId: $tenantId,
           featureCode: "governance.audit_evidence_pack",
           enabled: false
         }) { id slug }
       }`,
      { token: platformAdmin, variables: { tenantId: DEMO_TENANTS[0].id } },
    );
    expect(disableRes.errors).toBeUndefined();

    try {
      const blockedS4 = await gql('{ evidencePortfolios(first: 5) { edges { node { id } } } }', {
        token: adminA,
        tenant: 'demo-a',
      });
      expect(blockedS4.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

      const allowedS1 = await gql('{ governanceOverview { totalPlans } }', {
        token: adminA,
        tenant: 'demo-a',
      });
      expect(allowedS1.errors).toBeUndefined();
      expect(allowedS1.data!.governanceOverview.totalPlans).toBeGreaterThanOrEqual(1);
    } finally {
      await gql(
        `mutation($tenantId: ID!) {
           setTenantFeatureEntitlement(input: {
             tenantId: $tenantId,
             featureCode: "governance.audit_evidence_pack",
             enabled: true
           }) { id slug }
         }`,
        { token: platformAdmin, variables: { tenantId: DEMO_TENANTS[0].id } },
      );
    }
  });

  it('runs end-to-end PoE over tenant.document, distinguishes missing vs inadequate, enforces SoD, deduplicates Phase 3 review exceptions, and locks immutable report snapshots', async () => {
    const officer = await signToken({
      sub: 'gov-s4-officer',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const verifier = await signToken({
      sub: 'gov-s4-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });
    const admin = await signToken({
      sub: 'gov-s4-approver',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Seeded portfolios exist (4 scenarios: complete, reported>supported, missing, inadequate)
    const seededList = await gql(
      '{ evidencePortfolios(first: 20) { edges { node { id portfolioRef completenessStatus items { id itemRef verificationStatus } verifications { id verificationStatus exceptionId findingsCount } } } } }',
      { token: admin, tenant: 'demo-a' },
    );
    expect(seededList.errors).toBeUndefined();
    const seededNodes = seededList.data!.evidencePortfolios.edges.map((e: any) => e.node);
    expect(seededNodes.length).toBeGreaterThanOrEqual(4);
    expect(seededNodes.some((p: any) => p.completenessStatus === 'complete')).toBe(true);
    expect(seededNodes.some((p: any) => p.completenessStatus === 'missing_evidence')).toBe(true);
    expect(seededNodes.some((p: any) => p.completenessStatus === 'inadequate_evidence')).toBe(true);

    // 2. Find an indicator result without a portfolio yet (KPI-INT-DQ-08) & create a Phase 1 tenant.document
    const resQuery = await gql(
      '{ performanceResults(first: 20) { edges { node { id indicatorCode reportingPeriodCode performancePlanVersionId resultValue } } } }',
      { token: admin, tenant: 'demo-a' },
    );
    expect(resQuery.errors).toBeUndefined();
    const targetResult = resQuery
      .data!.performanceResults.edges.map((e: any) => e.node)
      .find((r: any) => r.indicatorCode === 'KPI-INT-DQ-08');
    expect(targetResult).toBeDefined();

    const docSha = createHash('sha256').update('synthetic-s4-int-pdf-bytes').digest('hex');
    const tenantClient = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    let docId: string;
    try {
      docId = await withTenant(tenantClient, DEMO_TENANTS[0].id, async (tx) => {
        const doc = await tx.db.document.create({
          data: {
            municipalityId: tx.tenantId,
            category: DocumentCategory.evidence,
            filename: 's4-int-recon-pack.pdf',
            contentType: 'application/pdf',
            byteSize: 4096,
            sha256: docSha,
            storageKey: `tenants/${tx.tenantId}/documents/s4-int-recon-pack.pdf`,
            uploadedBy: 'gov-s4-officer',
            isSynthetic: true,
          },
        });
        return doc.id;
      });
    } finally {
      await tenantClient.$disconnect();
    }

    // 3. Create portfolio (idempotent replay) -> initial completeness = missing_evidence
    const createPortQ = `mutation($resId: ID!) {
      createEvidencePortfolio(input: {
        portfolioRef: "POE-INT-DQ-08-S4",
        indicatorResultId: $resId,
        title: "Integration Test PoE for KPI-INT-DQ-08",
        requiredCategories: [document, calculation_record],
        minimumItemCount: 2,
        isSynthetic: true
      }) { id portfolioRef completenessStatus }
    }`;
    const port1 = await gql(createPortQ, {
      token: officer,
      tenant: 'demo-a',
      idempotencyKey: 'gov-s4-create-poe-1',
      variables: { resId: targetResult.id },
    });
    expect(port1.errors).toBeUndefined();
    expect(port1.data!.createEvidencePortfolio.completenessStatus).toBe('missing_evidence');

    const portReplay = await gql(createPortQ, {
      token: officer,
      tenant: 'demo-a',
      idempotencyKey: 'gov-s4-create-poe-1',
      variables: { resId: targetResult.id },
    });
    expect(portReplay.data!.createEvidencePortfolio.id).toBe(port1.data!.createEvidencePortfolio.id);
    const portfolioId: string = port1.data!.createEvidencePortfolio.id;

    // 4. Register v1 document item linked to Phase 1 Document (checksum inherited!) + calculation_record item
    const item1Res = await gql(
      `mutation($portId: ID!, $docId: ID!, $period: String!) {
        registerEvidence(input: {
          portfolioId: $portId,
          itemRef: "EV-INT-DOC-01",
          category: document,
          title: "Signed Reconciliation Sign-Off PDF",
          documentId: $docId,
          sourceSystemCode: "M360_DOCS",
          sourceRecordRef: "DOC-INT-01",
          reportingPeriodCode: $period,
          checksumSha256: "${'0'.repeat(64)}",
          isSynthetic: true
        }) { id checksumSha256 versionNumber document { id filename sha256 } }
      }`,
      {
        token: officer,
        tenant: 'demo-a',
        variables: { portId: portfolioId, docId, period: targetResult.reportingPeriodCode },
      },
    );
    expect(item1Res.errors).toBeUndefined();
    // Inherited authoritative checksum from Phase 1 tenant.document!
    expect(item1Res.data!.registerEvidence.checksumSha256).toBe(docSha);
    expect(item1Res.data!.registerEvidence.document.filename).toBe('s4-int-recon-pack.pdf');
    const item1Id: string = item1Res.data!.registerEvidence.id;

    const item2Res = await gql(
      `mutation($portId: ID!, $period: String!) {
        registerEvidence(input: {
          portfolioId: $portId,
          itemRef: "EV-INT-CALC-01",
          category: calculation_record,
          title: "Calculation Execution Lineage",
          sourceSystemCode: "M360_CONNECT",
          sourceRecordRef: "RECON-BATCH-INT-01",
          reportingPeriodCode: $period,
          checksumSha256: "${'1'.repeat(64)}",
          isSynthetic: true
        }) { id versionNumber }
      }`,
      {
        token: officer,
        tenant: 'demo-a',
        variables: { portId: portfolioId, period: targetResult.reportingPeriodCode },
      },
    );
    expect(item2Res.errors).toBeUndefined();
    const item2Id: string = item2Res.data!.registerEvidence.id;

    // 5. Add duplicate lineage references across both items to test duplicate_supporting_record
    for (const evId of [item1Id, item2Id]) {
      const refRes = await gql(
        `mutation($evId: ID!, $period: String!) {
          addEvidenceReference(input: {
            evidenceItemId: $evId,
            targetEntityType: calculation_execution,
            targetEntityId: "EXEC-DUP-INT-1",
            sourceSystemCode: "M360_CONNECT",
            sourceRecordRef: "RECON-DUP-999",
            reportingPeriodCode: $period,
            isSynthetic: true
          }) { id referenceSha256 }
        }`,
        {
          token: officer,
          tenant: 'demo-a',
          variables: { evId, period: targetResult.reportingPeriodCode },
        },
      );
      expect(refRes.errors).toBeUndefined();
      expect(refRes.data!.addEvidenceReference.referenceSha256).toMatch(/^[a-f0-9]{64}$/);
    }

    // 6. SoD check: uploader (same subject if granted tenant_admin) cannot self-verify
    const selfVerifierToken = await signToken({
      sub: 'gov-s4-officer',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const selfVerify = await gql(
      `mutation($id: ID!) {
        verifyEvidence(input: {
          evidenceItemId: $id,
          verificationStatus: adequate,
          verificationComment: "Attempting self-verification."
        }) { id }
      }`,
      { token: selfVerifierToken, tenant: 'demo-a', variables: { id: item1Id } },
    );
    expect(selfVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 7. Independent verifier marks item1 INADEQUATE -> portfolio becomes `inadequate_evidence` (NOT missing_evidence!)
    const markInadequate = await gql(
      `mutation($id: ID!) {
        verifyEvidence(input: {
          evidenceItemId: $id,
          verificationStatus: inadequate,
          verificationComment: "Unsigned draft cover sheet uploaded instead of final signed PDF."
        }) { id verificationStatus verifiedBy }
      }`,
      { token: verifier, tenant: 'demo-a', variables: { id: item1Id } },
    );
    expect(markInadequate.errors).toBeUndefined();
    expect(markInadequate.data!.verifyEvidence.verificationStatus).toBe('inadequate');

    const checkInadequatePort = await gql(
      'query($id: ID!) { evidencePortfolio(id: $id) { id completenessStatus completenessSummary } }',
      { token: verifier, tenant: 'demo-a', variables: { id: portfolioId } },
    );
    expect(checkInadequatePort.data!.evidencePortfolio.completenessStatus).toBe('inadequate_evidence');

    // 8. Reconcile with reportedValueOverride > calculated -> raises deduplicated Phase 3 exception; replay deduplicates!
    const recon1 = await gql(
      `mutation($portId: ID!) {
        reconcilePerformanceEvidence(input: {
          portfolioId: $portId,
          verificationTier: internal_review,
          reportedValueOverride: "0.9900",
          reviewerNotes: "Reported ratio exceeds calculated ratio with inadequate evidence and duplicate citation.",
          raiseExceptionIfFindings: true,
          isSynthetic: true
        }) {
          exceptionOutcome
          verification {
            id
            verificationStatus
            completenessStatus
            findingsCount
            findings { code indicatorOnly }
            exceptionId
            exception { id exceptionRef recurrenceCount }
            nonEndorsementNotice
          }
        }
      }`,
      { token: verifier, tenant: 'demo-a', variables: { portId: portfolioId } },
    );
    expect(recon1.errors).toBeUndefined();
    expect(recon1.data!.reconcilePerformanceEvidence.exceptionOutcome).toBe('created');
    const ver1 = recon1.data!.reconcilePerformanceEvidence.verification;
    expect(ver1.verificationStatus).toBe('reconciliation_exception_raised');
    expect(ver1.exceptionId).toBeTruthy();
    expect(ver1.findings.map((f: any) => f.code)).toEqual(
      expect.arrayContaining([
        'inadequate_evidence',
        'reported_vs_calculated_variance',
        'duplicate_supporting_record',
      ]),
    );
    expect(ver1.findings.every((f: any) => f.indicatorOnly === true)).toBe(true);

    // Second reconciliation pass on same findings -> deduplicates into the SAME open Phase 3 exception!
    const recon2 = await gql(
      `mutation($portId: ID!) {
        reconcilePerformanceEvidence(input: {
          portfolioId: $portId,
          verificationTier: internal_review,
          reportedValueOverride: "0.9900",
          reviewerNotes: "Second replay pass verifying zero duplicate exception creation.",
          raiseExceptionIfFindings: true,
          isSynthetic: true
        }) {
          exceptionOutcome
          verification { exceptionId exception { recurrenceCount } }
        }
      }`,
      { token: verifier, tenant: 'demo-a', variables: { portId: portfolioId } },
    );
    expect(recon2.errors).toBeUndefined();
    expect(recon2.data!.reconcilePerformanceEvidence.exceptionOutcome).toBe('deduplicated');
    expect(recon2.data!.reconcilePerformanceEvidence.verification.exceptionId).toBe(ver1.exceptionId);
    expect(recon2.data!.reconcilePerformanceEvidence.verification.exception.recurrenceCount).toBe(2);

    // 9. Supersede item1 with v2, verify both items adequate -> completeness becomes `complete`
    const item1v2 = await gql(
      `mutation($portId: ID!, $supId: ID!, $docId: ID!, $period: String!) {
        registerEvidence(input: {
          portfolioId: $portId,
          itemRef: "EV-INT-DOC-01",
          category: document,
          title: "Signed Reconciliation Sign-Off PDF (v2 Final)",
          documentId: $docId,
          sourceSystemCode: "M360_DOCS",
          sourceRecordRef: "DOC-INT-01-V2",
          reportingPeriodCode: $period,
          checksumSha256: "${docSha}",
          supersedesItemId: $supId,
          isSynthetic: true
        }) { id versionNumber supersedesItemId }
      }`,
      {
        token: officer,
        tenant: 'demo-a',
        variables: {
          portId: portfolioId,
          supId: item1Id,
          docId,
          period: targetResult.reportingPeriodCode,
        },
      },
    );
    expect(item1v2.errors).toBeUndefined();
    expect(item1v2.data!.registerEvidence.versionNumber).toBe(2);

    for (const idToVerify of [item1v2.data!.registerEvidence.id, item2Id]) {
      const ok = await gql(
        `mutation($id: ID!) {
          verifyEvidence(input: {
            evidenceItemId: $id,
            verificationStatus: adequate,
            verificationComment: "Verified signed v2 evidence artifact."
          }) { id verificationStatus }
        }`,
        { token: verifier, tenant: 'demo-a', variables: { id: idToVerify } },
      );
      expect(ok.errors).toBeUndefined();
      expect(ok.data!.verifyEvidence.verificationStatus).toBe('adequate');
    }

    const completePort = await gql('query($id: ID!) { evidencePortfolio(id: $id) { completenessStatus } }', {
      token: verifier,
      tenant: 'demo-a',
      variables: { id: portfolioId },
    });
    expect(completePort.data!.evidencePortfolio.completenessStatus).toBe('complete');

    // 10. Immutable Historical Report Snapshots: capture v1 -> SoD block -> independent approve -> immutability check -> v2 supersedes v1
    const snap1 = await gql(
      `mutation($planVerId: ID!) {
        captureGovernanceReportSnapshot(input: {
          snapshotCode: "SNAP-INT-S4-Q1",
          snapshotType: evidence_verification_pack,
          title: "Integration Test Q1 Evidence Snapshot",
          performancePlanVersionId: $planVerId,
          reportingPeriodCode: "Q1",
          financialYearEnd: 2027,
          isDemonstrationSnapshot: true,
          isSynthetic: true
        }) { id versionNumber approvalStatus payloadSha256 }
      }`,
      {
        token: officer,
        tenant: 'demo-a',
        variables: { planVerId: targetResult.performancePlanVersionId },
      },
    );
    expect(snap1.errors).toBeUndefined();
    expect(snap1.data!.captureGovernanceReportSnapshot.versionNumber).toBe(1);
    expect(snap1.data!.captureGovernanceReportSnapshot.approvalStatus).toBe('draft');
    const snap1Id: string = snap1.data!.captureGovernanceReportSnapshot.id;

    // Self-approval blocked by SoD
    const selfApproveSnap = await gql(
      `mutation($id: ID!) {
        approveGovernanceReportSnapshot(input: {
          snapshotId: $id,
          approvalNotes: "Attempting self-approval of snapshot."
        }) { id }
      }`,
      { token: selfVerifierToken, tenant: 'demo-a', variables: { id: snap1Id } },
    );
    expect(selfApproveSnap.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Independent approver approves v1
    const approvedSnap1 = await gql(
      `mutation($id: ID!) {
        approveGovernanceReportSnapshot(input: {
          snapshotId: $id,
          approvalNotes: "Independently verified and locked Q1 evidence snapshot."
        }) { id approvalStatus approvedBy }
      }`,
      { token: admin, tenant: 'demo-a', variables: { id: snap1Id } },
    );
    expect(approvedSnap1.errors).toBeUndefined();
    expect(approvedSnap1.data!.approveGovernanceReportSnapshot.approvalStatus).toBe('approved');

    // Re-approving locked snapshot blocked (CONFLICT)
    const reApprove = await gql(
      `mutation($id: ID!) {
        approveGovernanceReportSnapshot(input: {
          snapshotId: $id,
          approvalNotes: "Second approval attempt must fail."
        }) { id }
      }`,
      { token: admin, tenant: 'demo-a', variables: { id: snap1Id } },
    );
    expect(reApprove.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Capturing & approving v2 preserves v1 as `superseded`
    const snap2 = await gql(
      `mutation($planVerId: ID!) {
        captureGovernanceReportSnapshot(input: {
          snapshotCode: "SNAP-INT-S4-Q1",
          snapshotType: evidence_verification_pack,
          title: "Integration Test Q1 Evidence Snapshot (v2)",
          performancePlanVersionId: $planVerId,
          reportingPeriodCode: "Q1",
          financialYearEnd: 2027,
          isDemonstrationSnapshot: true,
          isSynthetic: true
        }) { id versionNumber approvalStatus }
      }`,
      {
        token: officer,
        tenant: 'demo-a',
        variables: { planVerId: targetResult.performancePlanVersionId },
      },
    );
    expect(snap2.data!.captureGovernanceReportSnapshot.versionNumber).toBe(2);

    await gql(
      `mutation($id: ID!) {
        approveGovernanceReportSnapshot(input: {
          snapshotId: $id,
          approvalNotes: "Approved v2 superseding v1."
        }) { id approvalStatus }
      }`,
      { token: admin, tenant: 'demo-a', variables: { id: snap2.data!.captureGovernanceReportSnapshot.id } },
    );

    const v1Check = await gql('query($id: ID!) { governanceReportSnapshot(id: $id) { id approvalStatus } }', {
      token: admin,
      tenant: 'demo-a',
      variables: { id: snap1Id },
    });
    expect(v1Check.data!.governanceReportSnapshot.approvalStatus).toBe('superseded');
  }, 60_000);

  it('enforces idempotent synthetic replay, strict forced-RLS cross-tenant isolation, and SHA-256 audit chain integrity', async () => {
    const adminA = await signToken({
      sub: 'gov-s4-iso-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const replay = await gql(
      'mutation { importSyntheticGovernanceSprint4(input: { metroCode: "NMA" }) { portfoliosImported itemsImported verificationsRecorded reportSnapshotsImported } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticGovernanceSprint4).toEqual({
      portfoliosImported: 0,
      itemsImported: 0,
      verificationsRecorded: 0,
      reportSnapshotsImported: 0,
    });

    // Forced RLS: demo-b sees ZERO rows across all 5 Sprint 4 tables
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const countsB = await withTenant(tenantDb, DEMO_TENANTS[1].id, async (tx) => {
        const portfolios = await tx.db.evidencePortfolio.count();
        const items = await tx.db.evidenceItem.count();
        const refs = await tx.db.evidenceReference.count();
        const verifications = await tx.db.evidenceVerification.count();
        const snapshots = await tx.db.governanceReportSnapshot.count();
        return { portfolios, items, refs, verifications, snapshots };
      });
      expect(countsB).toEqual({
        portfolios: 0,
        items: 0,
        refs: 0,
        verifications: 0,
        snapshots: 0,
      });

      const auditRepo = new AuditRepository();
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) => auditRepo.verifyChain(tx));
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThanOrEqual(5);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
