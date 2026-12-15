import type { Prisma as TenantPrisma, Role } from '../generated/tenant-prisma/client.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export class RoleInUseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleInUseError';
  }
}

export interface CreateRoleData {
  code: string;
  name: string;
  description?: string | null;
  permissions: readonly string[];
  isSystem?: boolean;
  isSynthetic?: boolean;
}

export interface UpdateRoleData {
  id: string;
  expectedVersion: number;
  name?: string;
  description?: string | null;
  permissions?: readonly string[];
}

/**
 * Tenant-scoped repository for custom roles (`tenant.role`, DATABASE_DESIGN §5, SECURITY §5).
 * Custom roles are composed strictly from platform-defined permissions validated by `@m360/permissions`.
 */
export class RoleRepository {
  async list(
    tx: TenantTx,
    first: number,
    afterCode?: string | null,
  ): Promise<{ items: Role[]; hasNextPage: boolean }> {
    const rows = await tx.db.role.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(afterCode ? { code: { gt: afterCode } } : {}),
      },
      orderBy: { code: 'asc' },
      take: first + 1,
    });
    const hasNextPage = rows.length > first;
    return { items: hasNextPage ? rows.slice(0, first) : rows, hasNextPage };
  }

  async findByCode(tx: TenantTx, code: string): Promise<Role | null> {
    return tx.db.role.findFirst({
      where: { municipalityId: tx.tenantId, code },
    });
  }

  async findById(tx: TenantTx, id: string): Promise<Role | null> {
    return tx.db.role.findFirst({
      where: { municipalityId: tx.tenantId, id },
    });
  }

  async findByCodes(tx: TenantTx, codes: readonly string[]): Promise<Role[]> {
    if (codes.length === 0) return [];
    return tx.db.role.findMany({
      where: {
        municipalityId: tx.tenantId,
        code: { in: [...codes] },
      },
    });
  }

  async create(tx: TenantTx, data: CreateRoleData): Promise<Role> {
    return tx.db.role.create({
      data: {
        municipalityId: tx.tenantId,
        code: data.code,
        name: data.name,
        description: data.description ?? null,
        permissions: [...data.permissions] as TenantPrisma.InputJsonValue,
        isSystem: data.isSystem ?? false,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
  }

  async update(tx: TenantTx, data: UpdateRoleData): Promise<Role> {
    const existing = await this.findById(tx, data.id);
    if (!existing) {
      throw new OptimisticConcurrencyError(`Role ${data.id} not found.`);
    }
    if (existing.isSystem) {
      throw new RoleInUseError(`System role "${existing.code}" cannot be modified.`);
    }
    const res = await tx.db.role.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.id,
        version: data.expectedVersion,
        isSystem: false,
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.permissions !== undefined
          ? { permissions: [...data.permissions] as TenantPrisma.InputJsonValue }
          : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Role ${data.id} could not be updated: stale version ${data.expectedVersion}.`,
      );
    }
    const reloaded = await this.findById(tx, data.id);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Role ${data.id} disappeared after update.`);
    }
    return reloaded;
  }

  async delete(tx: TenantTx, id: string): Promise<Role> {
    const existing = await this.findById(tx, id);
    if (!existing) {
      throw new OptimisticConcurrencyError(`Role ${id} not found.`);
    }
    if (existing.isSystem) {
      throw new RoleInUseError(`System role "${existing.code}" cannot be deleted.`);
    }
    const activeAssignments = await tx.db.roleAssignment.count({
      where: { municipalityId: tx.tenantId, roleCode: existing.code },
    });
    if (activeAssignments > 0) {
      throw new RoleInUseError(
        `Role "${existing.code}" still has ${activeAssignments} assignment(s). Revoke assignments before deleting.`,
      );
    }
    await tx.db.role.delete({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
    });
    return existing;
  }
}
