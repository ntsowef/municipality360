import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient as GeneratedTenantClient } from '../generated/tenant-prisma/client.js';

export type TenantClient = GeneratedTenantClient;
export type TenantPrismaTx = Parameters<Parameters<TenantClient['$transaction']>[0]>[0];

const TENANT_TX_BRAND = Symbol('M360_TENANT_TX');

/**
 * Branded tenant-scoped transaction handle. Repositories MUST accept only `TenantTx`, never a raw
 * `TenantClient`, guaranteeing `set_config('m360.tenant_id', ..., true)` ran for the current transaction.
 */
export interface TenantTx {
  readonly [TENANT_TX_BRAND]: true;
  readonly tenantId: string;
  readonly db: TenantPrismaTx;
}

export interface TenantClientOptions {
  /** Connection string for `m360_app` (DML only, NOBYPASSRLS). Never the migrator or superuser. */
  connectionString: string;
  /** Maximum pooled connections per database for this process. */
  poolMax?: number;
  applicationName?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidTenantIdError extends Error {
  constructor(value: string) {
    super(`Invalid tenant identifier (expected UUID): ${value.slice(0, 64)}`);
    this.name = 'InvalidTenantIdError';
  }
}

export function assertUuid(value: string): string {
  if (!UUID_RE.test(value)) {
    throw new InvalidTenantIdError(value);
  }
  return value.toLowerCase();
}

/**
 * Creates a Prisma client for a tenant database (`m360_tenant_pool` or dedicated `m360_tenant_<code>`).
 * Restricted by ESLint to `packages/database` and `apps/api/src/modules/tenancy`.
 */
export function createTenantClient(options: TenantClientOptions): TenantClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.poolMax ?? 10,
    application_name: options.applicationName ?? 'm360-tenant',
    options: '-c timezone=UTC',
  });
  return new GeneratedTenantClient({ adapter });
}

export interface WithTenantOptions {
  /** Interactive transaction timeout in ms (default 15 000). */
  timeout?: number;
  /** Max wait to acquire a transaction connection in ms (default 5 000). */
  maxWait?: number;
}

/**
 * The ONLY permitted entry point to tenant operational data (AGENTS.md C2, docs/MULTI_TENANCY.md §4).
 *
 * Opens a transaction and binds `m360.tenant_id` using transaction-local `set_config(..., true)` so
 * PostgreSQL forced RLS filters every read and write and pooled connections (including PgBouncer in
 * transaction pooling mode) can never leak tenant context after COMMIT or ROLLBACK.
 */
export async function withTenant<T>(
  client: TenantClient,
  tenantId: string,
  work: (tx: TenantTx) => Promise<T>,
  options?: WithTenantOptions,
): Promise<T> {
  const normalizedId = assertUuid(tenantId);
  return client.$transaction(
    async (prismaTx) => {
      // is_local = true (SET LOCAL semantics): automatically cleared at transaction end.
      await prismaTx.$executeRaw`SELECT set_config('m360.tenant_id', ${normalizedId}, true)`;
      const tenantTx: TenantTx = {
        [TENANT_TX_BRAND]: true,
        tenantId: normalizedId,
        db: prismaTx,
      };
      return work(tenantTx);
    },
    {
      timeout: options?.timeout ?? 15_000,
      maxWait: options?.maxWait ?? 5_000,
    },
  );
}
