import { Query, Resolver } from '@nestjs/graphql';

import { CheckPolicies } from '../authorisation/policies.decorator.js';
import { CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { TenantType, type ResolvedTenantContext } from './tenancy.types.js';

@RequireTenant()
@Resolver(() => TenantType)
export class TenancyResolver {
  @CheckPolicies((ability) => ability.can('read', 'Tenant'))
  @Query(() => TenantType, { description: 'Active municipal tenant resolved from token and x-m360-tenant.' })
  tenant(@CurrentTenant() current: ResolvedTenantContext): TenantType {
    return {
      id: current.id,
      slug: current.slug,
      demarcationCode: current.demarcationCode,
      municipalityName: current.municipalityName,
      isDemo: current.isDemo,
      status: current.status,
      hostingRegion: current.hostingRegion,
      placementTier: current.placement.tier,
      licensedModules: [...current.licensedModules],
      licensedFeatures: [...current.licensedFeatures],
    };
  }
}
