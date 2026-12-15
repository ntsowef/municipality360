import type { PlatformClient } from '../client.js';
import type {
  FeatureEntitlement,
  Module as ControlModuleRecord,
  ModuleDependency,
  ModuleEntitlement,
  ModuleFeature,
  Municipality,
  Prisma,
  Tenant,
  TenantDomain,
  TenantPlacement,
} from '../generated/prisma/client.js';
import { LicenceStatus, type PlacementTier, type TenantStatus } from '../generated/prisma/enums.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export class ModuleDependencyViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModuleDependencyViolationError';
  }
}

export interface PlatformModuleDetails extends ControlModuleRecord {
  features: ModuleFeature[];
  dependencies: ModuleDependency[];
  dependents: ModuleDependency[];
}

export interface PlatformTenantDetails extends Tenant {
  municipality: Pick<Municipality, 'id' | 'demarcationCode' | 'name' | 'provinceCode' | 'category'>;
  placements: TenantPlacement[];
  entitlements: ModuleEntitlement[];
  featureEntitlements: FeatureEntitlement[];
  domains: TenantDomain[];
}

export interface CreatePlatformTenantData {
  demarcationCode: string;
  slug: string;
  status: TenantStatus;
  isDemo: boolean;
  hostingRegion: string;
  tier: PlacementTier;
  databaseName: string;
  connectionSecretRef: string;
  validFrom: Date;
  initialModules?: readonly string[];
  licenceRef?: string | null;
}

const TENANT_INCLUDE = {
  municipality: {
    select: { id: true, demarcationCode: true, name: true, provinceCode: true, category: true },
  },
  placements: { orderBy: { validFrom: 'desc' as const } },
  entitlements: { orderBy: [{ moduleCode: 'asc' as const }, { validFrom: 'desc' as const }] },
  featureEntitlements: { orderBy: { featureCode: 'asc' as const } },
  domains: { orderBy: { hostname: 'asc' as const } },
};

const ACTIVE_LICENCE_STATUSES: LicenceStatus[] = [LicenceStatus.active, LicenceStatus.trial];

function isEntitlementEffectiveOn(ent: ModuleEntitlement, date: Date): boolean {
  if (!ACTIVE_LICENCE_STATUSES.includes(ent.status)) return false;
  if (ent.validFrom > date) return false;
  if (ent.validTo && ent.validTo <= date) return false;
  return true;
}

/**
 * Control-plane repository for Municipality / Tenant & Commercial Product administration (`m360_platform`, TEN-4).
 * Restricted exclusively to `platform_admin` control-plane services; never touches tenant operational DBs.
 * No automatic payment collection or municipal billing logic in Phase 1.
 */
export class TenantAdminRepository {
  constructor(private readonly db: PlatformClient) {}

  async listModules(): Promise<PlatformModuleDetails[]> {
    return this.db.module.findMany({
      include: {
        features: { orderBy: { code: 'asc' } },
        dependencies: { orderBy: { dependsOnCode: 'asc' } },
        dependents: { orderBy: { moduleCode: 'asc' } },
      },
      orderBy: { code: 'asc' },
    });
  }

  async listTenants(options: {
    status?: TenantStatus | null;
    first: number;
    afterSlug?: string | null;
  }): Promise<{ items: PlatformTenantDetails[]; hasNextPage: boolean }> {
    const andClauses: Prisma.TenantWhereInput[] = [];
    if (options.status) {
      andClauses.push({ status: options.status });
    }
    if (options.afterSlug) {
      andClauses.push({ slug: { gt: options.afterSlug } });
    }

    const rows = await this.db.tenant.findMany({
      where: andClauses.length > 0 ? { AND: andClauses } : {},
      include: TENANT_INCLUDE,
      orderBy: { slug: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findTenantById(id: string): Promise<PlatformTenantDetails | null> {
    return this.db.tenant.findUnique({
      where: { id },
      include: TENANT_INCLUDE,
    });
  }

  async createTenant(data: CreatePlatformTenantData): Promise<PlatformTenantDetails> {
    const municipality = await this.db.municipality.findUnique({
      where: { demarcationCode: data.demarcationCode.toUpperCase() },
      select: { id: true },
    });
    if (!municipality) {
      throw new Error(`Reference municipality "${data.demarcationCode}" does not exist.`);
    }

    const initialSet = new Set(data.initialModules ?? []);
    if (initialSet.size > 0) {
      const deps = await this.db.moduleDependency.findMany({
        where: { moduleCode: { in: [...initialSet] } },
      });
      const missing = deps.filter((d) => !initialSet.has(d.dependsOnCode));
      if (missing.length > 0) {
        const desc = missing.map((m) => `${m.moduleCode} requires ${m.dependsOnCode}`).join(', ');
        throw new ModuleDependencyViolationError(`Missing required product dependencies: ${desc}.`);
      }
    }

    return this.db.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          municipalityId: municipality.id,
          slug: data.slug.toLowerCase(),
          status: data.status,
          isDemo: data.isDemo,
          hostingRegion: data.hostingRegion,
        },
      });

      await tx.tenantPlacement.create({
        data: {
          tenantId: tenant.id,
          tier: data.tier,
          databaseName: data.databaseName,
          connectionSecretRef: data.connectionSecretRef,
          validFrom: data.validFrom,
        },
      });

      for (const moduleCode of initialSet) {
        await tx.moduleEntitlement.create({
          data: {
            tenantId: tenant.id,
            moduleCode,
            status: LicenceStatus.active,
            validFrom: data.validFrom,
            licenceRef: data.licenceRef?.trim() || 'PENDING-CONTRACT',
          },
        });
      }

      const full = await tx.tenant.findUnique({
        where: { id: tenant.id },
        include: TENANT_INCLUDE,
      });
      if (!full) {
        throw new Error('Created tenant could not be reloaded.');
      }
      return full;
    });
  }

  async updateTenantStatus(
    id: string,
    expectedVersion: number,
    status: TenantStatus,
  ): Promise<PlatformTenantDetails> {
    const res = await this.db.tenant.updateMany({
      where: { id, version: expectedVersion },
      data: { status, version: { increment: 1 } },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Tenant ${id} was not found or version ${expectedVersion} is stale.`,
      );
    }
    const reloaded = await this.findTenantById(id);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${id} disappeared after status update.`);
    }
    return reloaded;
  }

  async grantModuleEntitlement(input: {
    tenantId: string;
    moduleCode: string;
    status?: LicenceStatus;
    validFrom: Date;
    validTo?: Date | null;
    licenceRef?: string | null;
  }): Promise<PlatformTenantDetails> {
    const tenant = await this.findTenantById(input.tenantId);
    if (!tenant) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }

    const status = input.status ?? LicenceStatus.active;
    if (ACTIVE_LICENCE_STATUSES.includes(status)) {
      const deps = await this.db.moduleDependency.findMany({
        where: { moduleCode: input.moduleCode },
      });
      if (deps.length > 0) {
        const activeCodes = new Set(
          tenant.entitlements
            .filter((e) => isEntitlementEffectiveOn(e, input.validFrom))
            .map((e) => e.moduleCode),
        );
        const missing = deps.filter((d) => !activeCodes.has(d.dependsOnCode)).map((d) => d.dependsOnCode);
        if (missing.length > 0) {
          throw new ModuleDependencyViolationError(
            `Cannot enable "${input.moduleCode}" without active prerequisite product(s): ${missing.join(', ')}.`,
          );
        }
      }
    }

    await this.db.moduleEntitlement.create({
      data: {
        tenantId: input.tenantId,
        moduleCode: input.moduleCode,
        status,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
        licenceRef: input.licenceRef?.trim() || 'PENDING-CONTRACT',
      },
    });
    const reloaded = await this.findTenantById(input.tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }
    return reloaded;
  }

  private async assertNoActiveDependents(
    tenant: PlatformTenantDetails,
    entitlementId: string,
    moduleCode: string,
    asOf: Date,
  ): Promise<void> {
    // Check if another still-active entitlement covers the same moduleCode.
    const otherActiveSameModule = tenant.entitlements.some(
      (e) => e.id !== entitlementId && e.moduleCode === moduleCode && isEntitlementEffectiveOn(e, asOf),
    );
    if (otherActiveSameModule) return;

    const dependents = await this.db.moduleDependency.findMany({
      where: { dependsOnCode: moduleCode },
    });
    if (dependents.length === 0) return;

    const activeModules = new Set(
      tenant.entitlements
        .filter((e) => e.id !== entitlementId && isEntitlementEffectiveOn(e, asOf))
        .map((e) => e.moduleCode),
    );
    const blockedBy = dependents.filter((d) => activeModules.has(d.moduleCode)).map((d) => d.moduleCode);
    if (blockedBy.length > 0) {
      throw new ModuleDependencyViolationError(
        `Cannot disable "${moduleCode}" while dependent product(s) remain active: ${blockedBy.join(', ')}.`,
      );
    }
  }

  async updateModuleLicenceStatus(input: {
    tenantId: string;
    entitlementId: string;
    expectedVersion: number;
    status: LicenceStatus;
    validTo?: Date | null;
  }): Promise<PlatformTenantDetails> {
    const tenant = await this.findTenantById(input.tenantId);
    if (!tenant) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }
    const existing = tenant.entitlements.find((e) => e.id === input.entitlementId);
    if (!existing) {
      throw new OptimisticConcurrencyError(`Module entitlement ${input.entitlementId} not found for tenant.`);
    }

    const today = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()),
    );
    if (!ACTIVE_LICENCE_STATUSES.includes(input.status)) {
      await this.assertNoActiveDependents(tenant, existing.id, existing.moduleCode, today);
    } else {
      const deps = await this.db.moduleDependency.findMany({ where: { moduleCode: existing.moduleCode } });
      const activeCodes = new Set(
        tenant.entitlements
          .filter((e) => e.id !== existing.id && isEntitlementEffectiveOn(e, today))
          .map((e) => e.moduleCode),
      );
      const missing = deps.filter((d) => !activeCodes.has(d.dependsOnCode)).map((d) => d.dependsOnCode);
      if (missing.length > 0) {
        throw new ModuleDependencyViolationError(
          `Cannot activate "${existing.moduleCode}" without active prerequisite product(s): ${missing.join(', ')}.`,
        );
      }
    }

    const res = await this.db.moduleEntitlement.updateMany({
      where: { id: input.entitlementId, tenantId: input.tenantId, version: input.expectedVersion },
      data: {
        status: input.status,
        ...(input.validTo !== undefined ? { validTo: input.validTo } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Module entitlement ${input.entitlementId} version ${input.expectedVersion} is stale.`,
      );
    }
    const reloaded = await this.findTenantById(input.tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }
    return reloaded;
  }

  async revokeModuleEntitlement(
    tenantId: string,
    entitlementId: string,
    validTo: Date,
  ): Promise<PlatformTenantDetails> {
    const tenant = await this.findTenantById(tenantId);
    if (!tenant) {
      throw new OptimisticConcurrencyError(`Tenant ${tenantId} not found.`);
    }
    const existing = tenant.entitlements.find((e) => e.id === entitlementId);
    if (!existing) {
      throw new OptimisticConcurrencyError(`Module entitlement ${entitlementId} not found for tenant.`);
    }

    await this.assertNoActiveDependents(tenant, existing.id, existing.moduleCode, validTo);

    const res = await this.db.moduleEntitlement.updateMany({
      where: { id: entitlementId, tenantId },
      data: { status: LicenceStatus.revoked, validTo, version: { increment: 1 } },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(`Module entitlement ${entitlementId} not found for tenant.`);
    }
    const reloaded = await this.findTenantById(tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${tenantId} not found.`);
    }
    return reloaded;
  }

  async setFeatureEntitlement(input: {
    tenantId: string;
    featureCode: string;
    enabled: boolean;
    validFrom: Date;
    validTo?: Date | null;
    updatedBy: string;
  }): Promise<PlatformTenantDetails> {
    const tenant = await this.findTenantById(input.tenantId);
    if (!tenant) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }
    const feature = await this.db.moduleFeature.findUnique({ where: { code: input.featureCode } });
    if (!feature) {
      throw new Error(`Product feature "${input.featureCode}" does not exist.`);
    }
    if (input.enabled) {
      const moduleActive = tenant.entitlements.some(
        (e) => e.moduleCode === feature.moduleCode && isEntitlementEffectiveOn(e, input.validFrom),
      );
      if (!moduleActive) {
        throw new ModuleDependencyViolationError(
          `Cannot enable feature "${input.featureCode}" because product "${feature.moduleCode}" is not actively licensed for this tenant.`,
        );
      }
    }

    await this.db.featureEntitlement.upsert({
      where: { tenantId_featureCode: { tenantId: input.tenantId, featureCode: input.featureCode } },
      create: {
        tenantId: input.tenantId,
        featureCode: input.featureCode,
        enabled: input.enabled,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
        updatedBy: input.updatedBy,
      },
      update: {
        enabled: input.enabled,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
        updatedBy: input.updatedBy,
        version: { increment: 1 },
      },
    });
    const reloaded = await this.findTenantById(input.tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${input.tenantId} not found.`);
    }
    return reloaded;
  }

  async addTenantDomain(tenantId: string, hostname: string): Promise<PlatformTenantDetails> {
    await this.db.tenantDomain.create({
      data: {
        tenantId,
        hostname: hostname.toLowerCase(),
      },
    });
    const reloaded = await this.findTenantById(tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${tenantId} not found.`);
    }
    return reloaded;
  }

  async removeTenantDomain(tenantId: string, domainId: string): Promise<PlatformTenantDetails> {
    const res = await this.db.tenantDomain.deleteMany({
      where: { id: domainId, tenantId },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(`Domain ${domainId} not found for tenant.`);
    }
    const reloaded = await this.findTenantById(tenantId);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Tenant ${tenantId} not found.`);
    }
    return reloaded;
  }
}
