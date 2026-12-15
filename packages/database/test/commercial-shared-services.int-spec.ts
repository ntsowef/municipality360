import {
  checkTenantRlsCompliance,
  createPlatformClient,
  createTenantClient,
  DEMO_TENANTS,
  DocumentCategory,
  DocumentRepository,
  JobExecutionRepository,
  JobExecutionStatus,
  LicenceStatus,
  ModuleDependencyViolationError,
  NotificationChannel,
  NotificationRepository,
  NotificationStatus,
  PlacementTier,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventRepository,
  SecurityEventSeverity,
  TenantAdminRepository,
  TenantStatus,
  withTenant,
  type PlatformClient,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

describe('Phase 1 commercial entitlements & shared platform services (database integration)', () => {
  let db: PlatformTestDatabase;
  let platformDb: PlatformClient;
  let tenantApp: TenantClient;

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    platformDb = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });
  });

  afterAll(async () => {
    await Promise.all([platformDb.$disconnect(), tenantApp.$disconnect()]);
    await db.stop();
  });

  it('verifies forced RLS across all tenant tables', async () => {
    const report = await checkTenantRlsCompliance(db.tenantMigratorUrl);
    expect(report.violations).toEqual([]);
    expect(report.tablesChecked).toBeGreaterThanOrEqual(84);
  });

  it('seeds all 12 products with features and dependencies and enforces dependency rules & feature entitlements', async () => {
    const adminRepo = new TenantAdminRepository(platformDb);
    const modules = await adminRepo.listModules();
    expect(modules).toHaveLength(12);
    const indigent = modules.find((m) => m.code === 'indigent')!;
    expect(indigent.features.length).toBeGreaterThanOrEqual(3);
    expect(indigent.dependencies).toEqual([]);
    const revenue = modules.find((m) => m.code === 'revenue')!;
    expect(revenue.features.length).toBeGreaterThanOrEqual(4);
    expect(revenue.dependencies.map((d) => d.dependsOnCode)).toEqual(['connect']);

    // Cannot create a tenant with revenue without its dependency connect.
    await expect(
      adminRepo.createTenant({
        demarcationCode: 'CPT',
        slug: 'dep-violation-cpt',
        status: TenantStatus.onboarding,
        isDemo: true,
        hostingRegion: 'za-local',
        tier: PlacementTier.T1,
        databaseName: 'm360_tenant_pool',
        connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
        validFrom: new Date('2026-07-01T00:00:00Z'),
        initialModules: ['revenue'],
      }),
    ).rejects.toThrow(ModuleDependencyViolationError);

    // Create a clean tenant with only research first.
    const created = await adminRepo.createTenant({
      demarcationCode: 'CPT',
      slug: 'commercial-cpt',
      status: TenantStatus.active,
      isDemo: true,
      hostingRegion: 'za-local',
      tier: PlacementTier.T1,
      databaseName: 'm360_tenant_pool',
      connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
      validFrom: new Date('2026-07-01T00:00:00Z'),
      initialModules: ['research'],
    });

    // Enabling revenue without connect fails with ModuleDependencyViolationError.
    await expect(
      adminRepo.grantModuleEntitlement({
        tenantId: created.id,
        moduleCode: 'revenue',
        validFrom: new Date('2026-07-01T00:00:00Z'),
        licenceRef: 'LIC-REV-1',
      }),
    ).rejects.toThrow(ModuleDependencyViolationError);

    // Enabling connect then revenue (trial) succeeds.
    const withConnect = await adminRepo.grantModuleEntitlement({
      tenantId: created.id,
      moduleCode: 'connect',
      status: LicenceStatus.active,
      validFrom: new Date('2026-07-01T00:00:00Z'),
      licenceRef: 'LIC-CON-1',
    });
    const connectEnt = withConnect.entitlements.find((e) => e.moduleCode === 'connect')!;

    const withRev = await adminRepo.grantModuleEntitlement({
      tenantId: created.id,
      moduleCode: 'revenue',
      status: LicenceStatus.trial,
      validFrom: new Date('2026-07-01T00:00:00Z'),
      licenceRef: 'LIC-REV-TRIAL',
    });
    const revEnt = withRev.entitlements.find((e) => e.moduleCode === 'revenue')!;
    expect(revEnt.status).toBe(LicenceStatus.trial);

    // Cannot suspend or revoke connect while revenue is active/trial.
    await expect(
      adminRepo.updateModuleLicenceStatus({
        tenantId: created.id,
        entitlementId: connectEnt.id,
        expectedVersion: connectEnt.version,
        status: LicenceStatus.suspended,
      }),
    ).rejects.toThrow(ModuleDependencyViolationError);

    // Feature entitlement: toggle revenue.meter_gap_detection off, then reject toggling unlicensed water feature on.
    const featUpdated = await adminRepo.setFeatureEntitlement({
      tenantId: created.id,
      featureCode: 'revenue.meter_gap_detection',
      enabled: false,
      validFrom: new Date('2026-07-01T00:00:00Z'),
      updatedBy: 'platform-admin',
    });
    expect(
      featUpdated.featureEntitlements.find((f) => f.featureCode === 'revenue.meter_gap_detection')?.enabled,
    ).toBe(false);

    await expect(
      adminRepo.setFeatureEntitlement({
        tenantId: created.id,
        featureCode: 'water.water_balance',
        enabled: true,
        validFrom: new Date('2026-07-01T00:00:00Z'),
        updatedBy: 'platform-admin',
      }),
    ).rejects.toThrow(ModuleDependencyViolationError);

    // Suspend revenue first -> then suspending connect succeeds!
    await adminRepo.updateModuleLicenceStatus({
      tenantId: created.id,
      entitlementId: revEnt.id,
      expectedVersion: revEnt.version,
      status: LicenceStatus.suspended,
    });
    const suspendedConnect = await adminRepo.updateModuleLicenceStatus({
      tenantId: created.id,
      entitlementId: connectEnt.id,
      expectedVersion: connectEnt.version,
      status: LicenceStatus.suspended,
    });
    expect(suspendedConnect.entitlements.find((e) => e.id === connectEnt.id)?.status).toBe(
      LicenceStatus.suspended,
    );
  });

  it('enforces append-only tenant.security_event and strict tenant RLS isolation across security, notifications, documents, and jobs', async () => {
    const secRepo = new SecurityEventRepository();
    const notifRepo = new NotificationRepository();
    const docRepo = new DocumentRepository();
    const jobRepo = new JobExecutionRepository();

    const secEv = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      secRepo.record(tx, {
        severity: SecurityEventSeverity.warning,
        category: SecurityEventCategory.authorisation,
        eventType: 'rbac.denied',
        actor: 'analyst-a',
        outcome: SecurityEventOutcome.denied,
        resource: 'auditEvents',
        correlationId: 'corr-sec-1',
        details: { operation: 'auditEvents' },
      }),
    );

    // Append-only: UPDATE and DELETE must fail in PostgreSQL.
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) => tx.db.securityEvent.delete({ where: { id: secEv.id } })),
    ).rejects.toThrow();

    // Tenant B sees zero of Tenant A's security events.
    const secB = await withTenant(tenantApp, TENANT_B.id, (tx) => secRepo.list(tx, { first: 20 }));
    expect(secB.items).toHaveLength(0);

    // Notifications & preferences isolated per tenant.
    const notif = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      await notifRepo.upsertPreference(tx, {
        userSubject: 'analyst-a',
        category: 'config_approval',
        inAppEnabled: true,
        emailEnabled: false,
      });
      return notifRepo.create(tx, {
        recipientSubject: 'analyst-a',
        channel: NotificationChannel.in_app,
        category: 'config_approval',
        title: 'Config submitted',
        body: 'Version 2 awaiting review',
        correlationId: 'corr-notif-1',
        isSynthetic: true,
      });
    });
    expect(notif.status).toBe(NotificationStatus.sent);

    const unreadA = await withTenant(tenantApp, TENANT_A.id, (tx) => notifRepo.countUnread(tx, 'analyst-a'));
    expect(unreadA).toBe(1);
    const unreadB = await withTenant(tenantApp, TENANT_B.id, (tx) => notifRepo.countUnread(tx, 'analyst-a'));
    expect(unreadB).toBe(0);

    await withTenant(tenantApp, TENANT_A.id, (tx) => notifRepo.markRead(tx, notif.id, 'analyst-a'));
    expect(await withTenant(tenantApp, TENANT_A.id, (tx) => notifRepo.countUnread(tx, 'analyst-a'))).toBe(0);

    // Document metadata + controlled soft delete + tenant isolation.
    const doc = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      docRepo.create(tx, {
        category: DocumentCategory.evidence,
        filename: 'meter-audit.pdf',
        contentType: 'application/pdf',
        byteSize: 4096,
        sha256: 'a'.repeat(64),
        storageKey: `tenants/${TENANT_A.id}/documents/meter-audit.pdf`,
        entityType: 'OrgUnit',
        entityId: 'unit-1',
        uploadedBy: 'admin-a',
        isSynthetic: true,
      }),
    );
    expect(await withTenant(tenantApp, TENANT_B.id, (tx) => docRepo.findById(tx, doc.id))).toBeNull();
    const deletedDoc = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      docRepo.softDelete(tx, doc.id, doc.version, 'admin-a'),
    );
    expect(deletedDoc.deletedAt).not.toBeNull();
    expect(await withTenant(tenantApp, TENANT_A.id, (tx) => docRepo.findById(tx, doc.id))).toBeNull();

    // Job execution history lifecycle & tenant isolation.
    const exec = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      jobRepo.recordStart(tx, {
        queueName: 'domain-events',
        jobId: 'job-hist-1',
        jobName: 'domain.outbox_event',
        attempts: 1,
        correlationId: 'corr-job-1',
      }),
    );
    await withTenant(tenantApp, TENANT_A.id, (tx) => jobRepo.recordCompletion(tx, exec.id, 42));
    const histA = await withTenant(tenantApp, TENANT_A.id, (tx) => jobRepo.list(tx, { first: 10 }));
    expect(histA.items[0]?.status).toBe(JobExecutionStatus.completed);
    expect(histA.items[0]?.durationMs).toBe(42);
    const histB = await withTenant(tenantApp, TENANT_B.id, (tx) => jobRepo.list(tx, { first: 10 }));
    expect(histB.items).toHaveLength(0);
  });
});
