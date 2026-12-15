// Daily cryptographic audit-chain anchor to object storage (E4-2, AUD-2, AUD-3).
// Verifies every active tenant's SHA-256 audit chain and writes a signed anchor JSON manifest under
// `tenants/<tenantId>/audit-anchors/YYYY-MM-DD.json`.
//
// Usage: node --env-file=.env tools/anchor-audit.ts
import {
  AuditRepository,
  createPlatformClient,
  envSecretResolver,
  GENESIS_AUDIT_HASH,
  TenantClientRegistry,
  TenantStatus,
  withTenant,
} from '../packages/database/dist/index.js';
import { TenantObjectStorage } from '../packages/storage/dist/index.js';

async function main(): Promise<void> {
  const platformUrl = process.env.PLATFORM_DATABASE_URL;
  if (!platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required');
  }
  const bucket = process.env.S3_BUCKET_EVIDENCE ?? 'm360-evidence';
  const endpoint = process.env.S3_ENDPOINT_URL;

  const platformDb = createPlatformClient({
    connectionString: platformUrl,
    poolMax: 2,
    applicationName: 'm360-audit-anchor',
  });
  const registry = new TenantClientRegistry(envSecretResolver(), {
    poolMax: 2,
    applicationName: 'm360-audit-anchor',
  });
  const storage = new TenantObjectStorage({
    bucket,
    ...(endpoint ? { endpoint } : {}),
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: true,
  });
  const auditRepo = new AuditRepository();

  try {
    await storage.ensureBucket();
    const today = new Date();
    const anchoredDate = today.toISOString().slice(0, 10);
    const todayUtc = new Date(`${anchoredDate}T00:00:00Z`);

    const tenants = await platformDb.tenant.findMany({
      where: { status: TenantStatus.active },
      include: {
        placements: {
          where: {
            validFrom: { lte: todayUtc },
            OR: [{ validTo: null }, { validTo: { gte: todayUtc } }],
          },
          orderBy: { validFrom: 'desc' },
          take: 1,
        },
      },
      orderBy: { slug: 'asc' },
    });

    for (const tenant of tenants) {
      const placement = tenant.placements[0];
      if (!placement) continue;
      const client = await registry.getClient({
        databaseName: placement.databaseName,
        connectionSecretRef: placement.connectionSecretRef,
      });

      const { verification, latest } = await withTenant(client, tenant.id, async (tx) => {
        const check = await auditRepo.verifyChain(tx);
        const head = await tx.db.auditEvent.findFirst({
          where: { municipalityId: tx.tenantId },
          orderBy: { seq: 'desc' },
          select: { seq: true, hash: true },
        });
        return { verification: check, latest: head };
      });

      if (!verification.valid) {
        throw new Error(
          `Refusing to anchor broken audit chain for tenant ${tenant.slug}: seq=${verification.brokenAtSeq ?? '?'} (${verification.reason ?? 'unknown'})`,
        );
      }

      const receipt = await storage.writeAuditAnchor({
        anchorVersion: 1,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        anchoredDate,
        anchoredAt: new Date().toISOString(),
        chainValid: verification.valid,
        checkedCount: verification.checkedCount,
        latestSeq: latest ? latest.seq.toString() : '0',
        latestHash: latest ? latest.hash : GENESIS_AUDIT_HASH,
      });
      console.log(
        `Anchored tenant ${tenant.slug}: ${verification.checkedCount} event(s) -> s3://${receipt.bucket}/${receipt.key} (sha256=${receipt.sha256.slice(0, 12)}...)`,
      );
    }
  } finally {
    storage.destroy();
    await registry.disconnectAll();
    await platformDb.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
