import { Global, Module } from '@nestjs/common';

import { EntitlementService } from './entitlement.service.js';
import { TenancyResolver } from './tenancy.resolver.js';
import { TenantAdminResolver } from './tenant-admin.resolver.js';
import { TenantAdminService } from './tenant-admin.service.js';
import { TenantContextService } from './tenant-context.service.js';
import { TenantGuard } from './tenant.guard.js';
import { TenantResolutionService } from './tenant-resolution.service.js';

@Global()
@Module({
  providers: [
    TenantResolutionService,
    TenantContextService,
    TenantGuard,
    EntitlementService,
    TenancyResolver,
    TenantAdminService,
    TenantAdminResolver,
  ],
  exports: [TenantResolutionService, TenantContextService, TenantGuard, EntitlementService],
})
export class TenancyModule {}
