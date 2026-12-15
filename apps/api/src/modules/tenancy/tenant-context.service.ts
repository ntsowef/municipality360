import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { envSecretResolver, TenantClientRegistry, withTenant, type TenantTx } from '@m360/database';

import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import type { ResolvedTenantContext } from './tenancy.types.js';

/**
 * The sole application-layer entry point to tenant databases (AGENTS.md C2, ADR-0015).
 * Resolves the tenant's active physical database placement from `TenantClientRegistry` and runs
 * repository callbacks inside `withTenant` (`set_config('m360.tenant_id', $1, true)`).
 */
@Injectable()
export class TenantContextService implements OnApplicationShutdown {
  private readonly registry: TenantClientRegistry;

  constructor(@Inject(API_CONFIG) config: ApiConfig) {
    this.registry = new TenantClientRegistry(envSecretResolver(), {
      poolMax: config.database.poolMax,
      applicationName: 'm360-api-tenant',
    });
  }

  async runInTenant<T>(tenant: ResolvedTenantContext, work: (tx: TenantTx) => Promise<T>): Promise<T> {
    const client = await this.registry.getClient(tenant.placement);
    return withTenant(client, tenant.tenantId, work);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.registry.disconnectAll();
  }
}
