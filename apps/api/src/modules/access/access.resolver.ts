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
import { AccessService } from './access.service.js';
import {
  AssignUserRoleInput,
  CreateRoleInput,
  CreateTenantUserInput,
  PermissionConnection,
  PermissionListArgs,
  PermissionType,
  RoleAssignmentRecordType,
  RoleConnection,
  RoleDefinitionType,
  RoleListArgs,
  SetRoleAssignmentScopesInput,
  TenantUserConnection,
  TenantUserListArgs,
  TenantUserType,
  UnmaskedUserIdentifierType,
  UnmaskUserIdentifierInput,
  UpdateRoleInput,
  UpdateTenantUserInput,
} from './access.types.js';

/**
 * GraphQL API for tenant User Memberships, Service Accounts, Roles, Permissions, Scopes,
 * and Audited Unmasking (IAM-3..6, E3-5, E3-6).
 */
@RequireTenant()
@Resolver(() => TenantUserType)
export class AccessResolver {
  constructor(private readonly service: AccessService) {}

  @CheckPolicies((ability) => ability.can('read', 'Permission'))
  @Query(() => PermissionConnection, {
    description: 'Authoritative catalogue of platform permissions composable into custom tenant roles.',
    complexity: connectionComplexity,
  })
  permissions(
    @CurrentAbility() ability: AppAbility,
    @Args() args: PermissionListArgs,
  ): Connection<PermissionType> {
    return this.service.listPermissions(ability, args.category, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('read', 'Role'))
  @Query(() => RoleConnection, {
    description: 'Built-in tenant roles and custom roles defined for the active municipality.',
    complexity: connectionComplexity,
  })
  roles(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RoleListArgs,
  ): Promise<Connection<RoleDefinitionType>> {
    return this.service.listRoles(tenant, ability, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  @Mutation(() => RoleDefinitionType, {
    description: 'Creates a custom tenant role composed strictly from allow-listed platform permissions.',
  })
  createRole(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => CreateRoleInput }) input: CreateRoleInput,
  ): Promise<RoleDefinitionType> {
    return this.service.createRole(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  @Mutation(() => RoleDefinitionType, {
    description: 'Updates a custom tenant role name, description, or permissions (system roles immutable).',
  })
  updateRole(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateRoleInput }) input: UpdateRoleInput,
  ): Promise<RoleDefinitionType> {
    return this.service.updateRole(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'Role'))
  @Mutation(() => Boolean, {
    description: 'Deletes an unassigned custom tenant role (system and in-use roles rejected).',
  })
  deleteRole(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<boolean> {
    return this.service.deleteRole(tenant, principal, ability, id, correlationId);
  }

  @CheckPolicies((ability) => ability.can('read', 'UserProfile'))
  @Query(() => TenantUserConnection, {
    description: 'Tenant user profiles and service accounts with their role assignments and scopes.',
    complexity: connectionComplexity,
  })
  tenantUsers(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: TenantUserListArgs,
  ): Promise<Connection<TenantUserType>> {
    return this.service.listUsers(tenant, ability, {
      isServiceAccount: args.isServiceAccount,
      first: args.first,
      after: args.after,
    });
  }

  @CheckPolicies((ability) => ability.can('read', 'UserProfile'))
  @Query(() => TenantUserType, {
    nullable: true,
    description: 'Tenant user profile by ID within the active municipality.',
  })
  tenantUser(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<TenantUserType | null> {
    return this.service.getUser(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('manage', 'UserProfile'))
  @Mutation(() => TenantUserType, {
    description:
      'Creates a tenant user profile or tenant-bound service account (audited, Idempotency-Key supported).',
  })
  createTenantUser(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => CreateTenantUserInput }) input: CreateTenantUserInput,
  ): Promise<TenantUserType> {
    return this.service.createUser(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('manage', 'UserProfile'))
  @Mutation(() => TenantUserType, {
    description: 'Updates a tenant user profile display name or identifier hash (audited).',
  })
  updateTenantUser(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateTenantUserInput }) input: UpdateTenantUserInput,
  ): Promise<TenantUserType> {
    return this.service.updateUser(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'UserProfile'))
  @Mutation(() => RoleAssignmentRecordType, {
    description: 'Assigns a built-in or custom tenant role with optional org_unit/geo_area scopes to a user.',
  })
  assignUserRole(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AssignUserRoleInput }) input: AssignUserRoleInput,
  ): Promise<RoleAssignmentRecordType> {
    return this.service.assignRole(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'UserProfile'))
  @Mutation(() => Boolean, {
    description: 'Revokes a tenant role assignment (audited).',
  })
  revokeUserRole(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('assignmentId', { type: () => ID }) assignmentId: string,
  ): Promise<boolean> {
    return this.service.revokeRole(tenant, principal, ability, assignmentId, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'UserProfile'))
  @Mutation(() => RoleAssignmentRecordType, {
    description:
      'Replaces scope restrictions (org_unit, geo_area, module, source_system) on a role assignment.',
  })
  setRoleAssignmentScopes(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => SetRoleAssignmentScopesInput }) input: SetRoleAssignmentScopesInput,
  ): Promise<RoleAssignmentRecordType> {
    return this.service.setAssignmentScopes(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('unmask', 'UserProfile'))
  @Mutation(() => UnmaskedUserIdentifierType, {
    description:
      'Reveals a masked tenant user identifier hash and writes a mandatory audit event (IAM-5, E3-5).',
  })
  unmaskUserIdentifier(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UnmaskUserIdentifierInput }) input: UnmaskUserIdentifierInput,
  ): Promise<UnmaskedUserIdentifierType> {
    return this.service.unmaskUserIdentifier(tenant, principal, ability, input, correlationId);
  }
}
