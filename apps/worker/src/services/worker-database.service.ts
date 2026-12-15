import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import {
  createPlatformClient,
  envSecretResolver,
  TenantClientRegistry,
  TenantStatus,
  withTenant,
  type PlatformClient,
  type TenantPlacementTarget,
  type TenantTx,
} from '@m360/database';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';

export interface ActiveTenantTarget {
  tenantId: string;
  slug: string;
  placement: TenantPlacementTarget;
}

/**
 * The sole worker-layer entry point to platform and tenant databases (AGENTS.md C2, MULTI_TENANCY §6).
 * Re-verifies tenant status in `control.tenant` before opening any `withTenant` transaction.
 */
@Injectable()
export class WorkerDatabaseService implements OnApplicationShutdown {
  private readonly platformDb?: PlatformClient;
  private readonly platformUrl?: string;
  private readonly registry: TenantClientRegistry;

  constructor(@Inject(WORKER_CONFIG) config: WorkerConfig) {
    this.platformUrl = config.database.platformUrl;
    if (config.database.platformUrl) {
      this.platformDb = createPlatformClient({
        connectionString: config.database.platformUrl,
        poolMax: config.database.poolMax,
        applicationName: 'm360-worker',
      });
    }
    this.registry = new TenantClientRegistry(envSecretResolver(), {
      poolMax: config.database.poolMax,
      applicationName: 'm360-worker-tenant',
    });
  }

  get isConfigured(): boolean {
    return this.platformDb !== undefined;
  }

  getPlatformClient(): PlatformClient {
    if (!this.platformDb) {
      throw new Error('Platform database is not configured (PLATFORM_DATABASE_URL is unset).');
    }
    return this.platformDb;
  }

  getPlatformConnectionString(): string {
    if (!this.platformUrl) {
      throw new Error('Platform database URL is not configured (PLATFORM_DATABASE_URL is unset).');
    }
    return this.platformUrl;
  }

  async listActiveTenants(): Promise<ActiveTenantTarget[]> {
    if (!this.platformDb) return [];
    const today = new Date();
    const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const tenants = await this.platformDb.tenant.findMany({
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

    const targets: ActiveTenantTarget[] = [];
    for (const tenant of tenants) {
      const placement = tenant.placements[0];
      if (!placement) continue;
      targets.push({
        tenantId: tenant.id,
        slug: tenant.slug,
        placement: {
          databaseName: placement.databaseName,
          connectionSecretRef: placement.connectionSecretRef,
        },
      });
    }
    return targets;
  }

  async runInActiveTenant<T>(tenantId: string, work: (tx: TenantTx) => Promise<T>): Promise<T> {
    if (!this.platformDb) {
      throw new Error('Worker database access is not configured (PLATFORM_DATABASE_URL is unset).');
    }
    const today = new Date();
    const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const tenant = await this.platformDb.tenant.findFirst({
      where: { id: tenantId, status: TenantStatus.active },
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
    });
    const placement = tenant?.placements[0];
    if (!tenant || !placement) {
      throw new Error(`Tenant ${tenantId} is inactive or has no active placement.`);
    }

    const client = await this.registry.getClient({
      databaseName: placement.databaseName,
      connectionSecretRef: placement.connectionSecretRef,
    });
    return withTenant(client, tenant.id, work);
  }

  async runInTarget<T>(target: ActiveTenantTarget, work: (tx: TenantTx) => Promise<T>): Promise<T> {
    const client = await this.registry.getClient(target.placement);
    return withTenant(client, target.tenantId, work);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.registry.disconnectAll();
    if (this.platformDb) {
      await this.platformDb.$disconnect();
    }
  }
}
