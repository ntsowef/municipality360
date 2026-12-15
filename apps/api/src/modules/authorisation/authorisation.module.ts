import { Global, Module } from '@nestjs/common';

import { ModuleEntitlementGuard } from './module-entitlement.guard.js';
import { PoliciesGuard } from './policies.guard.js';

@Global()
@Module({
  providers: [PoliciesGuard, ModuleEntitlementGuard],
  exports: [PoliciesGuard, ModuleEntitlementGuard],
})
export class AuthorisationModule {}
