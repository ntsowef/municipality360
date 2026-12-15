import { Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import { listEffectivePermissions, type AppAbility } from '@m360/permissions';

import { CheckPolicies, CurrentAbility } from '../authorisation/policies.decorator.js';
import type { ResolvedTenantContext, TenantSummary } from '../tenancy/tenancy.types.js';
import { AllowedTenants, CurrentPrincipal, OptionalTenant } from './decorators.js';
import { PrincipalType } from './identity.types.js';

/** Authenticated caller introspection (`me` query, docs/GRAPHQL_API.md §7). */
@Resolver(() => PrincipalType)
export class IdentityResolver {
  @CheckPolicies((ability) => ability.can('read', 'Principal'))
  @Query(() => PrincipalType, {
    description:
      'Authenticated principal, allowed tenants, active tenant, permissions, and licensed modules/features.',
  })
  me(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() activeTenant: ResolvedTenantContext | undefined,
    @AllowedTenants() allowedTenants: readonly TenantSummary[],
  ): PrincipalType {
    const mapSummary = (t: TenantSummary) => ({
      id: t.id,
      slug: t.slug,
      demarcationCode: t.demarcationCode,
      municipalityName: t.municipalityName,
      isDemo: t.isDemo,
      status: t.status,
      licensedModules: [...t.licensedModules],
      licensedFeatures: [...t.licensedFeatures],
    });
    return {
      subject: principal.subject,
      displayName: principal.displayName,
      email: principal.email ?? null,
      roles: [...principal.roles],
      // TenantGuard enforces MFA on every non-@Public() operation before resolvers execute.
      mfaVerified: true,
      activeTenant: activeTenant ? mapSummary(activeTenant) : null,
      allowedTenants: allowedTenants.map(mapSummary),
      licensedModules: activeTenant ? [...activeTenant.licensedModules] : [],
      licensedFeatures: activeTenant ? [...activeTenant.licensedFeatures] : [],
      permissions: listEffectivePermissions(ability),
    };
  }
}
