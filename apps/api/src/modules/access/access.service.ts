import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  GeoAreaRepository,
  IdempotencyRepository,
  OptimisticConcurrencyError,
  OrgUnitRepository,
  OutboxRepository,
  RoleAssignmentRepository,
  RoleInUseError,
  RoleRepository,
  ScopeType,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventRepository,
  SecurityEventSeverity,
  TenantPrisma,
  UserProfileRepository,
  type Role,
  type RoleAssignmentRecord,
  type TenantTx,
  type UserProfileWithAssignments,
} from '@m360/database';
import {
  BUILT_IN_ROLE_CODES,
  BUILT_IN_ROLES,
  PERMISSION_CATALOGUE,
  validateTenantPermissions,
  type AppAbility,
} from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AssignmentScopeInput,
  AssignUserRoleInput,
  CreateRoleInput,
  CreateTenantUserInput,
  PermissionType,
  RoleAssignmentRecordType,
  RoleDefinitionType,
  SetRoleAssignmentScopesInput,
  TenantUserType,
  UnmaskedUserIdentifierType,
  UnmaskUserIdentifierInput,
  UpdateRoleInput,
  UpdateTenantUserInput,
} from './access.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_TENANT_ROLES = new Set(['platform_admin', 'platform_support']);

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function maskHash(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= 8) return '********';
  return `${'*'.repeat(value.length - 6)}${value.slice(-6)}`;
}

function toGraphqlAssignment(row: RoleAssignmentRecord): RoleAssignmentRecordType {
  return {
    id: row.id,
    roleCode: row.roleCode,
    validFrom: formatDate(row.validFrom),
    validTo: row.validTo ? formatDate(row.validTo) : null,
    scopes: row.scopes.map((s) => ({
      id: s.id,
      scopeType: s.scopeType,
      refId: s.refId,
    })),
  };
}

function toGraphqlUser(row: UserProfileWithAssignments): TenantUserType {
  return {
    id: row.id,
    oidcSubject: row.oidcSubject,
    displayName: row.displayName,
    // Always masked on list/read queries per IAM-5; explicit audited unmask mutation required to view raw hash.
    emailHashMasked: maskHash(row.emailHash),
    isServiceAccount: row.isServiceAccount,
    isSynthetic: row.isSynthetic,
    version: row.version,
    roleAssignments: row.roleAssignments.map(toGraphqlAssignment),
  };
}

function toGraphqlCustomRole(row: Role): RoleDefinitionType {
  const perms = Array.isArray(row.permissions)
    ? row.permissions.filter((p): p is string => typeof p === 'string')
    : [];
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    permissions: perms,
    isSystem: row.isSystem,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

/**
 * Application service for tenant User Memberships, Service Accounts (E3-6), Custom Roles,
 * Permission Catalogue, Scope Management, and Audited Field Unmasking (E3-5).
 */
@Injectable()
export class AccessService {
  private readonly userRepo = new UserProfileRepository();
  private readonly roleRepo = new RoleRepository();
  private readonly assignmentRepo = new RoleAssignmentRepository();
  private readonly securityEventRepo = new SecurityEventRepository();
  private readonly orgUnitRepo = new OrgUnitRepository();
  private readonly geoAreaRepo = new GeoAreaRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  listPermissions(
    ability: AppAbility,
    category: string | null | undefined,
    first: number,
    after?: string | null,
  ): Connection<PermissionType> {
    if (!ability.can('read', 'Permission')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view the permission catalogue.');
    }
    const all = PERMISSION_CATALOGUE.filter((p) => !category || p.category === category).sort((a, b) =>
      a.code.localeCompare(b.code),
    );
    let startIdx = 0;
    if (after) {
      const afterCode = decodeCursor(after);
      if (!afterCode) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      startIdx = all.findIndex((p) => p.code > afterCode);
      if (startIdx === -1) {
        return { edges: [], pageInfo: { hasNextPage: false, endCursor: null } };
      }
    }
    const slice = all.slice(startIdx, startIdx + first + 1);
    const hasNextPage = slice.length > first;
    const page = hasNextPage ? slice.slice(0, first) : slice;
    const edges = page.map((node) => ({
      cursor: encodeCursor(node.code),
      node,
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listRoles(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    first: number,
    after?: string | null,
  ): Promise<Connection<RoleDefinitionType>> {
    if (!ability.can('read', 'Role')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view roles.');
    }
    const custom = await this.tenancy.runInTenant(tenant, (tx) => this.roleRepo.list(tx, 100));
    const builtIn: RoleDefinitionType[] = BUILT_IN_ROLES.filter((r) => r.scope === 'tenant').map((r) => ({
      id: null,
      code: r.code,
      name: r.name,
      description: r.description,
      permissions: [...r.permissions],
      isSystem: true,
      isSynthetic: false,
      version: 1,
    }));
    const merged = [...builtIn, ...custom.items.map(toGraphqlCustomRole)].sort((a, b) =>
      a.code.localeCompare(b.code),
    );

    let startIdx = 0;
    if (after) {
      const afterCode = decodeCursor(after);
      if (!afterCode) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      startIdx = merged.findIndex((r) => r.code > afterCode);
      if (startIdx === -1) {
        return { edges: [], pageInfo: { hasNextPage: false, endCursor: null } };
      }
    }
    const slice = merged.slice(startIdx, startIdx + first + 1);
    const hasNextPage = slice.length > first;
    const page = hasNextPage ? slice.slice(0, first) : slice;
    const edges = page.map((node) => ({ cursor: encodeCursor(node.code), node }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async createRole(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateRoleInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<RoleDefinitionType> {
    if (!ability.can('manage', 'Role')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create custom roles.');
    }
    const code = input.code.trim().toLowerCase();
    if (BUILT_IN_ROLE_CODES.has(code)) {
      throw m360Error(
        M360ErrorCode.Conflict,
        `Role code "${code}" is reserved for a built-in platform role.`,
      );
    }
    const permCheck = validateTenantPermissions(input.permissions);
    if (!permCheck.valid) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        permCheck.invalidCodes.length > 0
          ? `Unknown or disallowed permissions: ${permCheck.invalidCodes.join(', ')}.`
          : 'A custom role must grant at least one valid permission.',
      );
    }

    const requestHash = idempotencyKey
      ? computeRequestHash('createRole', { code, name: input.name.trim(), permissions: permCheck.normalised })
      : undefined;

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey && requestHash) {
          const decision = await this.idempotencyRepo.begin<RoleDefinitionType>(
            tx,
            idempotencyKey,
            requestHash,
          );
          if (decision.kind === 'replay') return decision.response;
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key conflict on createRole.');
          }
        }
        const created = await this.roleRepo.create(tx, {
          code,
          name: input.name.trim(),
          description: input.description?.trim() ?? null,
          permissions: permCheck.normalised,
          isSystem: false,
          isSynthetic: tenant.isDemo,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'role.create',
          objectType: 'Role',
          objectId: created.id,
          diff: { code: created.code, name: created.name, permissions: permCheck.normalised },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'role.created',
          payload: { roleId: created.id, code: created.code },
          correlationId,
        });
        const dto = toGraphqlCustomRole(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
        }
        return dto;
      });
    } catch (err) {
      if (err instanceof TenantPrisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(M360ErrorCode.Conflict, `A custom role with code "${code}" already exists.`);
      }
      throw err;
    }
  }

  async updateRole(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateRoleInput,
    correlationId: string,
  ): Promise<RoleDefinitionType> {
    if (!ability.can('manage', 'Role')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update custom roles.');
    }
    let normalisedPerms: string[] | undefined;
    if (input.permissions !== undefined) {
      const permCheck = validateTenantPermissions(input.permissions);
      if (!permCheck.valid) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          permCheck.invalidCodes.length > 0
            ? `Unknown or disallowed permissions: ${permCheck.invalidCodes.join(', ')}.`
            : 'A custom role must grant at least one valid permission.',
        );
      }
      normalisedPerms = permCheck.normalised;
    }

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const before = await this.roleRepo.findById(tx, input.id);
        if (!before) throw m360Error(M360ErrorCode.NotFound, 'Custom role not found.');
        const updated = await this.roleRepo.update(tx, {
          id: input.id,
          expectedVersion: input.expectedVersion,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description?.trim() ?? null } : {}),
          ...(normalisedPerms !== undefined ? { permissions: normalisedPerms } : {}),
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'role.update',
          objectType: 'Role',
          objectId: updated.id,
          diff: {
            code: updated.code,
            beforePermissions: before.permissions,
            afterPermissions: updated.permissions,
          },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'role.updated',
          payload: { roleId: updated.id, code: updated.code },
          correlationId,
        });
        return toGraphqlCustomRole(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError || err instanceof RoleInUseError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async deleteRole(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    id: string,
    correlationId: string,
  ): Promise<boolean> {
    if (!ability.can('manage', 'Role')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to delete custom roles.');
    }
    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const deleted = await this.roleRepo.delete(tx, id);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'role.delete',
          objectType: 'Role',
          objectId: deleted.id,
          diff: { code: deleted.code, name: deleted.name },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'role.deleted',
          payload: { roleId: deleted.id, code: deleted.code },
          correlationId,
        });
        return true;
      });
    } catch (err) {
      if (err instanceof RoleInUseError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async listUsers(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: { isServiceAccount?: boolean | null; first: number; after?: string | null },
  ): Promise<Connection<TenantUserType>> {
    if (!ability.can('read', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to list tenant users.');
    }
    let afterSubject: string | null = null;
    if (options.after) {
      afterSubject = decodeCursor(options.after);
      if (!afterSubject) throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.userRepo.list(tx, {
        first: options.first,
        afterSubject,
        isServiceAccount: options.isServiceAccount,
      }),
    );
    const edges = items.map((row) => ({
      cursor: encodeCursor(row.oidcSubject),
      node: toGraphqlUser(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getUser(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<TenantUserType | null> {
    if (!ability.can('read', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read tenant users.');
    }
    if (!UUID_RE.test(id)) return null;
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.userRepo.findById(tx, id));
    return row ? toGraphqlUser(row) : null;
  }

  async createUser(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateTenantUserInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<TenantUserType> {
    if (!ability.can('manage', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create tenant users.');
    }
    const subject = input.oidcSubject.trim();
    const requestHash = idempotencyKey
      ? computeRequestHash('createTenantUser', {
          oidcSubject: subject,
          displayName: input.displayName.trim(),
          isServiceAccount: input.isServiceAccount,
        })
      : undefined;

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey && requestHash) {
          const decision = await this.idempotencyRepo.begin<TenantUserType>(tx, idempotencyKey, requestHash);
          if (decision.kind === 'replay') return decision.response;
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key conflict on createTenantUser.');
          }
        }
        const created = await this.userRepo.create(tx, {
          oidcSubject: subject,
          displayName: input.displayName.trim(),
          emailHash: input.emailHash?.toLowerCase() ?? null,
          isServiceAccount: input.isServiceAccount,
          isSynthetic: tenant.isDemo,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'user_profile.create',
          objectType: 'UserProfile',
          objectId: created.id,
          diff: {
            oidcSubject: created.oidcSubject,
            displayName: created.displayName,
            isServiceAccount: created.isServiceAccount,
          },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'user.created',
          payload: { userId: created.id, isServiceAccount: created.isServiceAccount },
          correlationId,
        });
        const dto = toGraphqlUser(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
        }
        return dto;
      });
    } catch (err) {
      if (err instanceof TenantPrisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(
          M360ErrorCode.Conflict,
          `A user profile with OIDC subject "${subject}" already exists.`,
        );
      }
      throw err;
    }
  }

  async updateUser(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateTenantUserInput,
    correlationId: string,
  ): Promise<TenantUserType> {
    if (!ability.can('manage', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update tenant users.');
    }
    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const before = await this.userRepo.findById(tx, input.id);
        if (!before) throw m360Error(M360ErrorCode.NotFound, 'Tenant user profile not found.');
        const updated = await this.userRepo.update(tx, {
          id: input.id,
          expectedVersion: input.expectedVersion,
          ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
          ...(input.emailHash !== undefined ? { emailHash: input.emailHash?.toLowerCase() ?? null } : {}),
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'user_profile.update',
          objectType: 'UserProfile',
          objectId: updated.id,
          diff: { beforeDisplayName: before.displayName, afterDisplayName: updated.displayName },
          correlationId,
        });
        return toGraphqlUser(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async assignRole(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AssignUserRoleInput,
    correlationId: string,
  ): Promise<RoleAssignmentRecordType> {
    if (!ability.can('manage', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to assign roles.');
    }
    const roleCode = input.roleCode.trim().toLowerCase();
    if (FORBIDDEN_TENANT_ROLES.has(roleCode)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        `Platform role "${roleCode}" cannot be assigned inside a municipal tenant.`,
      );
    }
    const validFrom = input.validFrom ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`) : todayUtc();
    const validTo = input.validTo ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`) : null;
    if (validTo && validTo < validFrom) {
      throw m360Error(M360ErrorCode.BadUserInput, 'validTo must be on or after validFrom.');
    }

    return this.tenancy.runInTenant(tenant, async (tx) => {
      const user = await this.userRepo.findById(tx, input.userId);
      if (!user) throw m360Error(M360ErrorCode.NotFound, 'Target tenant user profile not found.');

      if (!BUILT_IN_ROLE_CODES.has(roleCode)) {
        const custom = await this.roleRepo.findByCode(tx, roleCode);
        if (!custom) {
          throw m360Error(M360ErrorCode.BadUserInput, `Role "${roleCode}" does not exist in this tenant.`);
        }
      }

      if (input.scopes && input.scopes.length > 0) {
        await this.validateScopeTargets(tx, input.scopes);
      }

      const created = await this.assignmentRepo.assignRole(tx, {
        userId: user.id,
        roleCode,
        validFrom,
        validTo,
        scopes: input.scopes,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'role_assignment.assign',
        objectType: 'RoleAssignment',
        objectId: created.id,
        diff: {
          userId: user.id,
          oidcSubject: user.oidcSubject,
          roleCode,
          scopes: created.scopes.map((s) => ({ scopeType: s.scopeType, refId: s.refId })),
        },
        correlationId,
      });
      await this.outboxRepo.publish(tx, {
        topic: 'access.role_assigned',
        payload: { assignmentId: created.id, userId: user.id, roleCode },
        correlationId,
      });
      return toGraphqlAssignment(created);
    });
  }

  async revokeRole(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    assignmentId: string,
    correlationId: string,
  ): Promise<boolean> {
    if (!ability.can('manage', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to revoke role assignments.');
    }
    return this.tenancy.runInTenant(tenant, async (tx) => {
      const revoked = await this.assignmentRepo.revokeRole(tx, assignmentId);
      if (!revoked) throw m360Error(M360ErrorCode.NotFound, 'Role assignment not found.');
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'role_assignment.revoke',
        objectType: 'RoleAssignment',
        objectId: revoked.id,
        diff: { userId: revoked.userId, roleCode: revoked.roleCode },
        correlationId,
      });
      await this.outboxRepo.publish(tx, {
        topic: 'access.role_revoked',
        payload: { assignmentId: revoked.id, userId: revoked.userId, roleCode: revoked.roleCode },
        correlationId,
      });
      return true;
    });
  }

  async setAssignmentScopes(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: SetRoleAssignmentScopesInput,
    correlationId: string,
  ): Promise<RoleAssignmentRecordType> {
    if (!ability.can('manage', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update role assignment scopes.');
    }
    return this.tenancy.runInTenant(tenant, async (tx) => {
      await this.validateScopeTargets(tx, input.scopes);
      const updated = await this.assignmentRepo.replaceScopes(tx, input.assignmentId, input.scopes);
      if (!updated) throw m360Error(M360ErrorCode.NotFound, 'Role assignment not found.');

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'role_assignment.set_scopes',
        objectType: 'RoleAssignment',
        objectId: updated.id,
        diff: {
          userId: updated.userId,
          roleCode: updated.roleCode,
          scopes: updated.scopes.map((s) => ({ scopeType: s.scopeType, refId: s.refId })),
        },
        correlationId,
      });
      return toGraphqlAssignment(updated);
    });
  }

  /**
   * Audited field unmasking (E3-5, IAM-5): requires `pii:unmask` permission and records a mandatory
   * hash-chained audit event with the caller's justification before returning the unmasked digest.
   */
  async unmaskUserIdentifier(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UnmaskUserIdentifierInput,
    correlationId: string,
  ): Promise<UnmaskedUserIdentifierType> {
    if (!ability.can('unmask', 'UserProfile')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You do not hold pii:unmask permission in this tenant.');
    }
    return this.tenancy.runInTenant(tenant, async (tx) => {
      const user = await this.userRepo.findById(tx, input.userId);
      if (!user) throw m360Error(M360ErrorCode.NotFound, 'Tenant user profile not found.');

      const audit = await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'pii.unmask',
        objectType: 'UserProfile',
        objectId: user.id,
        diff: { field: 'emailHash', reason: input.reason.trim() },
        correlationId,
      });
      await this.securityEventRepo.record(tx, {
        severity: SecurityEventSeverity.warning,
        category: SecurityEventCategory.pii_access,
        eventType: 'pii.unmask',
        actor: principal.subject,
        outcome: SecurityEventOutcome.allowed,
        resource: `UserProfile:${user.id}`,
        correlationId,
        details: { field: 'emailHash', auditEventId: audit.id },
      });
      return {
        userId: user.id,
        emailHash: user.emailHash,
        auditEventId: audit.id,
      };
    });
  }

  private async validateScopeTargets(tx: TenantTx, scopes: readonly AssignmentScopeInput[]): Promise<void> {
    for (const scope of scopes) {
      if (scope.scopeType === ScopeType.org_unit) {
        const unit = await this.orgUnitRepo.findById(tx, scope.refId);
        if (!unit) {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            `Scope target org_unit ${scope.refId} does not exist in this tenant.`,
          );
        }
      } else if (scope.scopeType === ScopeType.geo_area) {
        const area = await this.geoAreaRepo.findById(tx, scope.refId);
        if (!area) {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            `Scope target geo_area ${scope.refId} does not exist in this tenant.`,
          );
        }
      }
    }
  }
}
