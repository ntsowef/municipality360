// Verifies the cryptographic SHA-256 audit hash chain for every active tenant (AUD-3, E4-2).
import { config as loadEnv } from 'dotenv';

import { createPlatformClient } from './client.js';
import { TenantStatus } from './generated/prisma/enums.js';
import { AuditRepository } from './repositories/audit.repository.js';
import { envSecretResolver, TenantClientRegistry } from './tenant/tenant-client-registry.js';
import { withTenant } from './tenant/tenant-context.js';

loadEnv({ path: '../../.env', quiet: true });

async function main(): Promise<void> {
  const platformUrl = process.env.PLATFORM_DATABASE_URL ?? process.env.PLATFORM_MIGRATION_DATABASE_URL;
  if (!platformUrl) throw new Error('PLATFORM_DATABASE_URL is not set.');

  const platformDb = createPlatformClient({
    connectionString: platformUrl,
    poolMax: 2,
    applicationName: 'm360-audit-verify',
  });
  const registry = new TenantClientRegistry(envSecretResolver(), {
    poolMax: 2,
    applicationName: 'm360-audit-verify',
  });
  const auditRepo = new AuditRepository();

  let failures = 0;
  try {
    const tenants = await platformDb.tenant.findMany({
      where: { status: TenantStatus.active },
      include: { placements: { where: { validTo: null }, orderBy: { validFrom: 'desc' }, take: 1 } },
      orderBy: { slug: 'asc' },
    });

    for (const tenant of tenants) {
      const placement = tenant.placements[0];
      if (!placement) continue;
      const client = await registry.getClient({
        databaseName: placement.databaseName,
        connectionSecretRef: placement.connectionSecretRef,
      });
      const result = await withTenant(client, tenant.id, (tx) => auditRepo.verifyChain(tx));
      if (!result.valid) {
        console.error(
          `Audit chain FAILED for tenant ${tenant.slug}: ${result.reason ?? 'unknown error'} (checked ${result.checkedCount}).`,
        );
        failures += 1;
      } else {
        console.log(
          `Audit chain verified for tenant ${tenant.slug}: ${result.checkedCount} event(s) intact.`,
        );
      }
    }
  } finally {
    await registry.disconnectAll();
    await platformDb.$disconnect();
  }

  if (failures > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
