import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { OrgUnitService } from './org-unit.service.js';
import {
  AddOrgUnitMemberInput,
  CreateOrgUnitInput,
  OrgUnitConnection,
  OrgUnitListArgs,
  OrgUnitMemberConnection,
  OrgUnitMembersArgs,
  OrgUnitMemberType,
  OrgUnitType,
  RemoveOrgUnitMemberInput,
  RetireOrgUnitInput,
  UpdateOrgUnitInput,
} from './org-unit.types.js';

/** Tenant-scoped organisational units & team memberships (OIDC + MFA + TenantGuard + CASL 3-layer + forced RLS). */
@RequireTenant()
@Resolver(() => OrgUnitType)
export class OrgUnitResolver {
  constructor(private readonly service: OrgUnitService) {}

  @CheckPolicies((ability) => ability.can('read', 'OrgUnit'))
  @Query(() => OrgUnitConnection, {
    description:
      'Organisational units (municipal entities, directorates, departments, business units, teams, depots) belonging to the active tenant.',
    complexity: connectionComplexity,
  })
  orgUnits(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: OrgUnitListArgs,
  ): Promise<Connection<OrgUnitType>> {
    return this.service.list(tenant, ability, {
      first: args.first,
      after: args.after,
      kind: args.kind,
      parentId: args.parentId,
      includeRetired: args.includeRetired,
    });
  }

  @CheckPolicies((ability) => ability.can('read', 'OrgUnit'))
  @Query(() => OrgUnitType, {
    nullable: true,
    description:
      'Organisational unit by ID within the active tenant. Returns null if absent or in another tenant.',
  })
  orgUnit(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<OrgUnitType | null> {
    return this.service.findById(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'OrgUnitMembership'))
  @Query(() => OrgUnitMemberConnection, {
    description: 'Users assigned to a team, business unit, or department within the active tenant.',
    complexity: connectionComplexity,
  })
  orgUnitMembers(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: OrgUnitMembersArgs,
  ): Promise<Connection<OrgUnitMemberType>> {
    return this.service.listMembers(tenant, ability, args.orgUnitId, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('create', 'OrgUnit'))
  @Mutation(() => OrgUnitType, {
    description:
      'Create an organisational unit inside the active tenant (audited, outbox, Idempotency-Key supported).',
  })
  createOrgUnit(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => CreateOrgUnitInput }) input: CreateOrgUnitInput,
  ): Promise<OrgUnitType> {
    return this.service.create(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('update', 'OrgUnit'))
  @Mutation(() => OrgUnitType, {
    description: 'Updates an organisational unit name, kind, or parent inside the active tenant (audited).',
  })
  updateOrgUnit(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateOrgUnitInput }) input: UpdateOrgUnitInput,
  ): Promise<OrgUnitType> {
    return this.service.update(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('update', 'OrgUnit'))
  @Mutation(() => OrgUnitType, {
    description: 'Retires an organisational unit by setting validTo (audited, preserves history).',
  })
  retireOrgUnit(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RetireOrgUnitInput }) input: RetireOrgUnitInput,
  ): Promise<OrgUnitType> {
    return this.service.retire(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'OrgUnitMembership'))
  @Mutation(() => OrgUnitMemberType, {
    description: 'Adds or updates a user membership (member or lead) inside a team or organisational unit.',
  })
  addOrgUnitMember(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AddOrgUnitMemberInput }) input: AddOrgUnitMemberInput,
  ): Promise<OrgUnitMemberType> {
    return this.service.addMember(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'OrgUnitMembership'))
  @Mutation(() => Boolean, {
    description: 'Removes a user from a team or organisational unit (audited).',
  })
  removeOrgUnitMember(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RemoveOrgUnitMemberInput }) input: RemoveOrgUnitMemberInput,
  ): Promise<boolean> {
    return this.service.removeMember(tenant, principal, ability, input, correlationId);
  }
}
