import type { Prisma as TenantPrisma, SourceSystem } from '../generated/tenant-prisma/client.js';
import type {
  DataClassification,
  SourceSystemCategory,
  SourceSystemEnvironment,
  SourceSystemStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export interface ListSourceSystemsOptions {
  first: number;
  afterCode?: string | null;
  category?: SourceSystemCategory | null;
  operationalStatus?: SourceSystemStatus | null;
  environment?: SourceSystemEnvironment | null;
  search?: string | null;
  /** Optional CASL Layer-3 scope filter (`sourceSystemWhereForAbility`). */
  scopeWhere?: TenantPrisma.SourceSystemWhereInput;
}

export interface CreateSourceSystemData {
  code: string;
  name: string;
  orgUnitId?: string | null;
  municipalEntity?: string | null;
  department?: string | null;
  category: SourceSystemCategory;
  vendor: string;
  systemVersion?: string | null;
  environment: SourceSystemEnvironment;
  description?: string | null;
  businessOwner?: string | null;
  technicalOwner?: string | null;
  authoritativeDomains: string[];
  integrationMethods: string[];
  dataClassification: DataClassification;
  operationalStatus: SourceSystemStatus;
  authorisationRef?: string | null;
  isSynthetic?: boolean;
}

export interface UpdateSourceSystemData {
  id: string;
  expectedVersion: number;
  name?: string;
  orgUnitId?: string | null;
  municipalEntity?: string | null;
  department?: string | null;
  category?: SourceSystemCategory;
  vendor?: string;
  systemVersion?: string | null;
  environment?: SourceSystemEnvironment;
  description?: string | null;
  businessOwner?: string | null;
  technicalOwner?: string | null;
  authoritativeDomains?: string[];
  integrationMethods?: string[];
  dataClassification?: DataClassification;
  operationalStatus?: SourceSystemStatus;
  authorisationRef?: string | null;
}

/**
 * Tenant-scoped repository for `tenant.source_system` (forced RLS, read-only enforced by DB CHECK).
 */
export class SourceSystemRepository {
  async list(
    tx: TenantTx,
    options: ListSourceSystemsOptions,
  ): Promise<{ items: SourceSystem[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.SourceSystemWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.category) andClauses.push({ category: options.category });
    if (options.operationalStatus) andClauses.push({ operationalStatus: options.operationalStatus });
    if (options.environment) andClauses.push({ environment: options.environment });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { name: { contains: q, mode: 'insensitive' } },
          { vendor: { contains: q, mode: 'insensitive' } },
          { department: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (options.afterCode) andClauses.push({ code: { gt: options.afterCode } });
    if (options.scopeWhere) andClauses.push(options.scopeWhere);

    const rows = await tx.db.sourceSystem.findMany({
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
    scopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<SourceSystem | null> {
    const andClauses: TenantPrisma.SourceSystemWhereInput[] = [{ municipalityId: tx.tenantId }, { id }];
    if (scopeWhere) andClauses.push(scopeWhere);
    return tx.db.sourceSystem.findFirst({ where: { AND: andClauses } });
  }

  async findByCode(tx: TenantTx, code: string): Promise<SourceSystem | null> {
    return tx.db.sourceSystem.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
    });
  }

  async create(tx: TenantTx, data: CreateSourceSystemData): Promise<SourceSystem> {
    return tx.db.sourceSystem.create({
      data: {
        municipalityId: tx.tenantId,
        code: data.code,
        name: data.name,
        orgUnitId: data.orgUnitId ?? null,
        municipalEntity: data.municipalEntity ?? null,
        department: data.department ?? null,
        category: data.category,
        vendor: data.vendor,
        systemVersion: data.systemVersion ?? null,
        environment: data.environment,
        description: data.description ?? null,
        businessOwner: data.businessOwner ?? null,
        technicalOwner: data.technicalOwner ?? null,
        authoritativeDomains: data.authoritativeDomains,
        integrationMethods: data.integrationMethods,
        dataClassification: data.dataClassification,
        operationalStatus: data.operationalStatus,
        readOnlyMode: true,
        authorisationRef: data.authorisationRef ?? null,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
  }

  async update(tx: TenantTx, data: UpdateSourceSystemData): Promise<SourceSystem> {
    const res = await tx.db.sourceSystem.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.id,
        version: data.expectedVersion,
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.orgUnitId !== undefined ? { orgUnitId: data.orgUnitId } : {}),
        ...(data.municipalEntity !== undefined ? { municipalEntity: data.municipalEntity } : {}),
        ...(data.department !== undefined ? { department: data.department } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.vendor !== undefined ? { vendor: data.vendor } : {}),
        ...(data.systemVersion !== undefined ? { systemVersion: data.systemVersion } : {}),
        ...(data.environment !== undefined ? { environment: data.environment } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.businessOwner !== undefined ? { businessOwner: data.businessOwner } : {}),
        ...(data.technicalOwner !== undefined ? { technicalOwner: data.technicalOwner } : {}),
        ...(data.authoritativeDomains !== undefined
          ? { authoritativeDomains: data.authoritativeDomains }
          : {}),
        ...(data.integrationMethods !== undefined ? { integrationMethods: data.integrationMethods } : {}),
        ...(data.dataClassification !== undefined ? { dataClassification: data.dataClassification } : {}),
        ...(data.operationalStatus !== undefined ? { operationalStatus: data.operationalStatus } : {}),
        ...(data.authorisationRef !== undefined ? { authorisationRef: data.authorisationRef } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Source system ${data.id} was not found or version ${data.expectedVersion} is stale.`,
      );
    }
    const updated = await this.findById(tx, data.id);
    if (!updated) {
      throw new OptimisticConcurrencyError(`Source system ${data.id} disappeared after update.`);
    }
    return updated;
  }
}
