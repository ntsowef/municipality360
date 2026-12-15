import type { OrgUnit, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type { OrgUnitKind } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export interface ListOrgUnitsOptions {
  first: number;
  afterCode?: string | null;
  kind?: OrgUnitKind | null;
  parentId?: string | null;
  includeRetired?: boolean;
  /** Optional CASL Layer-3 Prisma scope filter (`accessibleBy(ability).ofType('OrgUnit')`). */
  scopeWhere?: TenantPrisma.OrgUnitWhereInput;
}

export interface CreateOrgUnitData {
  code: string;
  name: string;
  kind: OrgUnitKind;
  parentId?: string | null;
  validFrom: Date;
  validTo?: Date | null;
  isSynthetic?: boolean;
}

export interface UpdateOrgUnitData {
  id: string;
  expectedVersion: number;
  name?: string;
  kind?: OrgUnitKind;
  parentId?: string | null;
  validTo?: Date | null;
}

/**
 * Tenant-scoped repository for `tenant.org_unit` (municipal entities, directorates, departments,
 * business units, teams, and depots). Accepts `TenantTx` only so every query runs under forced RLS.
 */
export class OrgUnitRepository {
  async list(
    tx: TenantTx,
    options: ListOrgUnitsOptions,
  ): Promise<{ items: OrgUnit[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.OrgUnitWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.kind) {
      andClauses.push({ kind: options.kind });
    }
    if (options.parentId !== undefined && options.parentId !== null) {
      andClauses.push({ parentId: options.parentId });
    }
    if (!options.includeRetired) {
      const todayUtc = new Date(
        Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()),
      );
      andClauses.push({ OR: [{ validTo: null }, { validTo: { gt: todayUtc } }] });
    }
    if (options.afterCode) {
      andClauses.push({ code: { gt: options.afterCode } });
    }
    if (options.scopeWhere) {
      andClauses.push(options.scopeWhere);
    }

    const rows = await tx.db.orgUnit.findMany({
      where: { AND: andClauses },
      orderBy: { code: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findById(
    tx: TenantTx,
    id: string,
    scopeWhere?: TenantPrisma.OrgUnitWhereInput,
  ): Promise<OrgUnit | null> {
    const andClauses: TenantPrisma.OrgUnitWhereInput[] = [{ municipalityId: tx.tenantId }, { id }];
    if (scopeWhere) {
      andClauses.push(scopeWhere);
    }
    return tx.db.orgUnit.findFirst({
      where: { AND: andClauses },
    });
  }

  async create(tx: TenantTx, data: CreateOrgUnitData): Promise<OrgUnit> {
    return tx.db.orgUnit.create({
      data: {
        // Tenant ownership always comes from the validated transaction context, never from caller input.
        municipalityId: tx.tenantId,
        code: data.code,
        name: data.name,
        kind: data.kind,
        parentId: data.parentId ?? null,
        validFrom: data.validFrom,
        validTo: data.validTo ?? null,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
  }

  async update(tx: TenantTx, data: UpdateOrgUnitData): Promise<OrgUnit> {
    const updated = await tx.db.orgUnit.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.id,
        version: data.expectedVersion,
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.kind !== undefined ? { kind: data.kind } : {}),
        ...(data.parentId !== undefined ? { parentId: data.parentId } : {}),
        ...(data.validTo !== undefined ? { validTo: data.validTo } : {}),
        version: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      throw new OptimisticConcurrencyError(
        `Organisational unit ${data.id} was not found or version ${data.expectedVersion} is stale.`,
      );
    }
    const row = await this.findById(tx, data.id);
    if (!row) {
      throw new OptimisticConcurrencyError(`Organisational unit ${data.id} disappeared after update.`);
    }
    return row;
  }

  async retire(tx: TenantTx, id: string, expectedVersion: number, validTo: Date): Promise<OrgUnit> {
    return this.update(tx, { id, expectedVersion, validTo });
  }
}
