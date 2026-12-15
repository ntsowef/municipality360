import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal } from '../identity/decorators.js';
import { TenantAdminService } from './tenant-admin.service.js';
import {
  AddTenantDomainInput,
  CreatePlatformTenantInput,
  GrantTenantModuleEntitlementInput,
  PlatformModuleConnection,
  PlatformModuleType,
  PlatformTenantConnection,
  PlatformTenantListArgs,
  PlatformTenantType,
  RemoveTenantDomainInput,
  RevokeTenantModuleEntitlementInput,
  SetTenantFeatureEntitlementInput,
  UpdatePlatformTenantStatusInput,
  UpdateTenantModuleLicenceStatusInput,
} from './tenant-admin.types.js';

/**
 * Control-plane Municipality / Tenant administration API (`platform_admin` only, TEN-4).
 * Intentionally NOT decorated with `@RequireTenant()`: operates exclusively on `m360_platform`
 * and never accesses any tenant operational database (ADR-0015 §7).
 */
@Resolver(() => PlatformTenantType)
export class TenantAdminResolver {
  constructor(private readonly service: TenantAdminService) {}

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Query(() => PlatformModuleConnection, {
    description: 'Platform catalogue of separately licensable M360 modules (platform_admin only).',
  })
  platformModules(@CurrentAbility() ability: AppAbility): Promise<Connection<PlatformModuleType>> {
    return this.service.listModules(ability);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Query(() => PlatformTenantConnection, {
    description: 'Control-plane municipal tenants ordered by slug (platform_admin only).',
    complexity: connectionComplexity,
  })
  platformTenants(
    @CurrentAbility() ability: AppAbility,
    @Args() args: PlatformTenantListArgs,
  ): Promise<Connection<PlatformTenantType>> {
    return this.service.listTenants(ability, args.status, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Query(() => PlatformTenantType, {
    nullable: true,
    description: 'Control-plane municipal tenant by ID (platform_admin only).',
  })
  platformTenant(
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<PlatformTenantType | null> {
    return this.service.findTenant(ability, id);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description:
      'Provisions a new municipal tenant in the control plane with initial placement and module licences.',
  })
  createPlatformTenant(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => CreatePlatformTenantInput }) input: CreatePlatformTenantInput,
  ): Promise<PlatformTenantType> {
    return this.service.createTenant(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Updates a municipal tenant lifecycle status (onboarding, active, suspended, offboarded).',
  })
  updatePlatformTenantStatus(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => UpdatePlatformTenantStatusInput }) input: UpdatePlatformTenantStatusInput,
  ): Promise<PlatformTenantType> {
    return this.service.updateTenantStatus(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Grants an effective-dated M360 module entitlement to a municipal tenant.',
  })
  grantTenantModuleEntitlement(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => GrantTenantModuleEntitlementInput })
    input: GrantTenantModuleEntitlementInput,
  ): Promise<PlatformTenantType> {
    return this.service.grantModuleEntitlement(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description:
      'Ends an active module entitlement for a municipal tenant (enforces product dependency rules).',
  })
  revokeTenantModuleEntitlement(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => RevokeTenantModuleEntitlementInput })
    input: RevokeTenantModuleEntitlementInput,
  ): Promise<PlatformTenantType> {
    return this.service.revokeModuleEntitlement(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Updates a municipal product licence status (trial, active, suspended, expired, revoked).',
  })
  updateTenantModuleLicenceStatus(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => UpdateTenantModuleLicenceStatusInput })
    input: UpdateTenantModuleLicenceStatusInput,
  ): Promise<PlatformTenantType> {
    return this.service.updateModuleLicenceStatus(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Enables or disables a specific product feature entitlement for a municipal tenant.',
  })
  setTenantFeatureEntitlement(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input', { type: () => SetTenantFeatureEntitlementInput })
    input: SetTenantFeatureEntitlementInput,
  ): Promise<PlatformTenantType> {
    return this.service.setFeatureEntitlement(ability, principal, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Registers a custom hostname for a municipal tenant.',
  })
  addTenantDomain(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => AddTenantDomainInput }) input: AddTenantDomainInput,
  ): Promise<PlatformTenantType> {
    return this.service.addTenantDomain(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PlatformTenant'))
  @Mutation(() => PlatformTenantType, {
    description: 'Removes a custom hostname from a municipal tenant.',
  })
  removeTenantDomain(
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => RemoveTenantDomainInput }) input: RemoveTenantDomainInput,
  ): Promise<PlatformTenantType> {
    return this.service.removeTenantDomain(ability, input);
  }
}
