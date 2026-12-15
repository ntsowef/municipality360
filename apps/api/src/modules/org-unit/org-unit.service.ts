import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  OptimisticConcurrencyError,
  OrgUnitMembershipRepository,
  OrgUnitRepository,
  OutboxRepository,
  TenantPrisma,
  type OrgUnit,
  type OrgUnitKind,
  type OrgUnitMembershipWithUser,
} from '@m360/database';
import { asOrgUnitSubject, orgUnitWhereForAbility, type AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AddOrgUnitMemberInput,
  CreateOrgUnitInput,
  OrgUnitMemberType,
  OrgUnitType,
  RemoveOrgUnitMemberInput,
  RetireOrgUnitInput,
  UpdateOrgUnitInput,
} from './org-unit.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function toGraphqlOrgUnit(row: OrgUnit): OrgUnitType {
  return {
    id: row.id,
    parentId: row.parentId,
    kind: row.kind,
    code: row.code,
    name: row.name,
    validFrom: formatDate(row.validFrom),
    validTo: row.validTo ? formatDate(row.validTo) : null,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function toGraphqlMember(row: OrgUnitMembershipWithUser): OrgUnitMemberType {
  return {
    id: row.id,
    orgUnitId: row.orgUnitId,
    userId: row.userId,
    oidcSubject: row.user.oidcSubject,
    displayName: row.user.displayName,
    membershipRole: row.membershipRole,
    validFrom: formatDate(row.validFrom),
    validTo: row.validTo ? formatDate(row.validTo) : null,
  };
}

/**
 * Application service for tenant organisational units (ADR-0021 Layers 2 & 3, ADR-0017 outbox, AUD-1).
 * Reaches tenant data exclusively through `TenantContextService.runInTenant` (`withTenant` + forced RLS).
 */
@Injectable()
export class OrgUnitService {
  private readonly repository = new OrgUnitRepository();
  private readonly membershipRepo = new OrgUnitMembershipRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: {
      first: number;
      after?: string | null;
      kind?: OrgUnitKind | null;
      parentId?: string | null;
      includeRetired?: boolean;
    },
  ): Promise<Connection<OrgUnitType>> {
    if (!ability.can('read', 'OrgUnit')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to list organisational units.');
    }

    let afterCode: string | null = null;
    if (options.after) {
      afterCode = decodeCursor(options.after);
      if (!afterCode || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/.test(afterCode)) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
    }

    const scopeWhere = orgUnitWhereForAbility(ability, 'read');
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repository.list(tx, {
        first: options.first,
        afterCode,
        kind: options.kind,
        parentId: options.parentId,
        includeRetired: options.includeRetired,
        scopeWhere,
      }),
    );
    const edges = items.map((row) => ({
      cursor: encodeCursor(row.code),
      node: toGraphqlOrgUnit(row),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async findById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<OrgUnitType | null> {
    if (!ability.can('read', 'OrgUnit')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read organisational units.');
    }
    if (!UUID_RE.test(id)) {
      return null;
    }

    const scopeWhere = orgUnitWhereForAbility(ability, 'read');
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.repository.findById(tx, id, scopeWhere));
    if (!row) return null;

    // Layer-2 object-level defence in depth alongside Layer-3 Prisma scope filter.
    if (!ability.can('read', asOrgUnitSubject(row))) {
      return null;
    }
    return toGraphqlOrgUnit(row);
  }

  async create(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateOrgUnitInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<OrgUnitType> {
    if (!ability.can('create', 'OrgUnit')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create organisational units.');
    }

    const validFrom = input.validFrom
      ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`)
      : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

    const normalizedInput = {
      code: input.code.trim(),
      name: input.name.trim(),
      kind: input.kind,
      parentId: input.parentId ?? null,
      validFrom: formatDate(validFrom),
    };
    const requestHash = idempotencyKey ? computeRequestHash('createOrgUnit', normalizedInput) : undefined;

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey && requestHash) {
          const decision = await this.idempotencyRepo.begin<OrgUnitType>(tx, idempotencyKey, requestHash);
          if (decision.kind === 'replay') {
            return decision.response;
          }
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              decision.reason === 'PAYLOAD_MISMATCH'
                ? 'Idempotency-Key was already used with a different request payload.'
                : 'A request with this Idempotency-Key is currently in progress.',
            );
          }
        }

        const row = await this.repository.create(tx, {
          code: normalizedInput.code,
          name: normalizedInput.name,
          kind: normalizedInput.kind,
          parentId: normalizedInput.parentId,
          validFrom,
          isSynthetic: tenant.isDemo,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'org_unit.create',
          objectType: 'OrgUnit',
          objectId: row.id,
          diff: {
            code: row.code,
            name: row.name,
            kind: row.kind,
            parentId: row.parentId,
            validFrom: formatDate(row.validFrom),
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic: 'org_unit.created',
          payload: {
            orgUnitId: row.id,
            code: row.code,
            name: row.name,
            kind: row.kind,
          },
          correlationId,
        });

        const dto = toGraphqlOrgUnit(row);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
        }
        return dto;
      });
    } catch (error) {
      if (error instanceof TenantPrisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          throw m360Error(M360ErrorCode.Conflict, 'An organisational unit with that code already exists.');
        }
        if (error.code === 'P2003') {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            'Parent organisational unit does not exist in this tenant.',
          );
        }
      }
      throw error;
    }
  }

  async update(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateOrgUnitInput,
    correlationId: string,
  ): Promise<OrgUnitType> {
    if (!ability.can('update', 'OrgUnit')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update organisational units.');
    }
    if (input.parentId === input.id) {
      throw m360Error(M360ErrorCode.BadUserInput, 'An organisational unit cannot be its own parent.');
    }
    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const before = await this.repository.findById(tx, input.id);
        if (!before) {
          throw m360Error(M360ErrorCode.NotFound, 'Organisational unit not found.');
        }
        const updated = await this.repository.update(tx, {
          id: input.id,
          expectedVersion: input.expectedVersion,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'org_unit.update',
          objectType: 'OrgUnit',
          objectId: updated.id,
          diff: {
            before: { name: before.name, kind: before.kind, parentId: before.parentId },
            after: { name: updated.name, kind: updated.kind, parentId: updated.parentId },
          },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'org_unit.updated',
          payload: { orgUnitId: updated.id, code: updated.code, kind: updated.kind },
          correlationId,
        });
        return toGraphqlOrgUnit(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof TenantPrisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'Parent organisational unit does not exist in this tenant.',
        );
      }
      throw err;
    }
  }

  async retire(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RetireOrgUnitInput,
    correlationId: string,
  ): Promise<OrgUnitType> {
    if (!ability.can('update', 'OrgUnit')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to retire organisational units.');
    }
    const validTo = input.validTo
      ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`)
      : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.repository.findById(tx, input.id);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Organisational unit not found.');
        }
        const retired = await this.repository.retire(tx, input.id, input.expectedVersion, validTo);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'org_unit.retire',
          objectType: 'OrgUnit',
          objectId: retired.id,
          diff: { code: retired.code, validTo: formatDate(validTo) },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'org_unit.retired',
          payload: { orgUnitId: retired.id, code: retired.code, validTo: formatDate(validTo) },
          correlationId,
        });
        return toGraphqlOrgUnit(retired);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async listMembers(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    orgUnitId: string,
    first: number,
    after?: string | null,
  ): Promise<Connection<OrgUnitMemberType>> {
    if (!ability.can('read', 'OrgUnitMembership')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view team/unit members.');
    }
    let afterId: string | null = null;
    if (after) {
      afterId = decodeCursor(after);
      if (!afterId || !UUID_RE.test(afterId)) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
    }
    const scopeWhere = orgUnitWhereForAbility(ability, 'read');
    return this.tenancy.runInTenant(tenant, async (tx) => {
      const unit = await this.repository.findById(tx, orgUnitId, scopeWhere);
      if (!unit) {
        return { edges: [], pageInfo: { hasNextPage: false, endCursor: null } };
      }
      const { items, hasNextPage } = await this.membershipRepo.listMembers(tx, orgUnitId, first, afterId);
      const edges = items.map((row) => ({
        cursor: encodeCursor(row.id),
        node: toGraphqlMember(row),
      }));
      return {
        edges,
        pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
      };
    });
  }

  async addMember(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AddOrgUnitMemberInput,
    correlationId: string,
  ): Promise<OrgUnitMemberType> {
    if (!ability.can('manage', 'OrgUnitMembership')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage team/unit memberships.');
    }
    const validFrom = input.validFrom
      ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`)
      : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const mem = await this.membershipRepo.addMember(tx, {
          orgUnitId: input.orgUnitId,
          userId: input.userId,
          membershipRole: input.membershipRole,
          validFrom,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'org_unit_membership.upsert',
          objectType: 'OrgUnitMembership',
          objectId: mem.id,
          diff: {
            orgUnitId: mem.orgUnitId,
            userId: mem.userId,
            membershipRole: mem.membershipRole,
          },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'org_unit.member_updated',
          payload: { orgUnitId: mem.orgUnitId, userId: mem.userId, membershipRole: mem.membershipRole },
          correlationId,
        });
        return toGraphqlMember(mem);
      });
    } catch (err) {
      if (err instanceof TenantPrisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'Organisational unit or user profile not found in this tenant.',
        );
      }
      throw err;
    }
  }

  async removeMember(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RemoveOrgUnitMemberInput,
    correlationId: string,
  ): Promise<boolean> {
    if (!ability.can('manage', 'OrgUnitMembership')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage team/unit memberships.');
    }
    return this.tenancy.runInTenant(tenant, async (tx) => {
      const removed = await this.membershipRepo.removeMember(tx, input.orgUnitId, input.userId);
      if (removed) {
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'org_unit_membership.remove',
          objectType: 'OrgUnitMembership',
          objectId: `${input.orgUnitId}:${input.userId}`,
          diff: { orgUnitId: input.orgUnitId, userId: input.userId },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'org_unit.member_removed',
          payload: { orgUnitId: input.orgUnitId, userId: input.userId },
          correlationId,
        });
      }
      return removed;
    });
  }
}
