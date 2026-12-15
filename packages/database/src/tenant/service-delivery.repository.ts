import { randomUUID } from 'node:crypto';

import {
  computeServiceStandardSha256,
  doStandardWindowsOverlap,
  evaluateServiceRequestIntelligence as runServiceIntelligenceEngine,
  ServiceCategoryInputSchema,
  ServiceRoutingConfigInputSchema,
  ServiceStandardInputSchema,
  type ServiceCategoryInput,
  type ServiceCategoryRecord,
  type ServiceRequestIntelligenceInput,
  type ServiceRequestIntelligenceReport,
  type ServiceRoutingConfigInput,
  type ServiceRoutingConfigRecord,
  type ServiceStandardInput,
  type ServiceStandardRecord,
  type SyntheticServiceDataset,
} from '@m360/service-engine';

import {
  Prisma,
  type CanonicalServiceRequest,
  type GeoArea,
  type OrgUnit,
  type ServiceCategory,
  type ServiceRoutingConfig,
  type ServiceStandard,
  type SourceSystem,
} from '../generated/tenant-prisma/client.js';
import {
  CanonicalPriority,
  DataClassification,
  ServiceDomain,
  ServiceRequestStatus,
  SourceSystemCategory,
  SourceSystemEnvironment,
  SourceSystemStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export class ServiceStandardOverlapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceStandardOverlapError';
  }
}

export class ServiceRoutingConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceRoutingConflictError';
  }
}

export class ServiceEntityNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceEntityNotFoundError';
  }
}

export type ServiceCategoryWithRelations = ServiceCategory & {
  parent: Pick<ServiceCategory, 'id' | 'code' | 'name'> | null;
  defaultOrgUnit: Pick<OrgUnit, 'id' | 'code' | 'name'> | null;
  _count: {
    children: number;
    standards: number;
    routingConfigs: number;
  };
};

export type ServiceStandardWithCategory = ServiceStandard & {
  serviceCategory: Pick<ServiceCategory, 'id' | 'code' | 'name' | 'domain'>;
};

export type ServiceRoutingConfigWithRelations = ServiceRoutingConfig & {
  serviceCategory: Pick<ServiceCategory, 'id' | 'code' | 'name' | 'domain'>;
  geoArea: Pick<GeoArea, 'id' | 'code' | 'name' | 'kind'> | null;
  orgUnit: Pick<OrgUnit, 'id' | 'code' | 'name' | 'kind'>;
  escalationOrgUnit: Pick<OrgUnit, 'id' | 'code' | 'name' | 'kind'> | null;
};

export type CanonicalServiceRequestWithRelations = CanonicalServiceRequest & {
  sourceSystem: Pick<SourceSystem, 'id' | 'code' | 'name'>;
  orgUnit: Pick<OrgUnit, 'id' | 'code' | 'name'> | null;
  geoArea: Pick<GeoArea, 'id' | 'code' | 'name'> | null;
  _count: {
    workOrders: number;
  };
};

export interface ServiceOverviewSummary {
  totalCategories: number;
  parentCategories: number;
  subcategories: number;
  totalStandards: number;
  activeStandards: number;
  demonstrationStandards: number;
  totalRoutingConfigs: number;
  activeRoutingConfigs: number;
  totalServiceRequests: number;
  openBacklogCount: number;
  resolvedRequestCount: number;
  incorrectRoutingCount: number;
  potentialDuplicateClusterCount: number;
  potentialDuplicateRequestCount: number;
  legitimateRepeatCount: number;
  staleRequestCount: number;
  overdueIncidentCount: number;
  reopenedIncidentCount: number;
  usesDemonstrationStandards: boolean;
  hasSyntheticData: boolean;
  asOf: string;
}

export interface ListServiceCategoriesOptions {
  domain?: ServiceDomain | null;
  parentId?: string | null;
  activeOnly?: boolean | null;
  search?: string | null;
}

export interface ListServiceStandardsOptions {
  serviceCategoryId?: string | null;
  priority?: CanonicalPriority | null;
  activeOnly?: boolean | null;
}

export interface ListServiceRoutingConfigsOptions {
  serviceCategoryId?: string | null;
  geoAreaId?: string | null;
  activeOnly?: boolean | null;
}

export interface ListServiceRequestsOptions {
  first: number;
  afterExternalReference?: string | null;
  search?: string | null;
  serviceCategory?: string | null;
  priority?: CanonicalPriority | null;
  normalisedStatus?: ServiceRequestStatus | null;
  department?: string | null;
  ward?: string | null;
  openOnly?: boolean | null;
}

export interface UpsertServiceCategoryRepoInput extends Omit<
  ServiceCategoryInput,
  'parentCode' | 'defaultOrgUnitCode'
> {
  parentId?: string | null;
  parentCode?: string | null;
  defaultOrgUnitId?: string | null;
  defaultOrgUnitCode?: string | null;
}

export interface UpsertServiceStandardRepoInput extends Omit<ServiceStandardInput, 'serviceCategoryCode'> {
  serviceCategoryId?: string | null;
  serviceCategoryCode?: string | null;
}

export interface UpsertServiceRoutingConfigRepoInput extends Omit<
  ServiceRoutingConfigInput,
  'serviceCategoryCode' | 'orgUnitCode' | 'geoAreaCode' | 'escalationOrgUnitCode'
> {
  serviceCategoryId?: string | null;
  serviceCategoryCode?: string | null;
  geoAreaId?: string | null;
  geoAreaCode?: string | null;
  orgUnitId?: string | null;
  orgUnitCode?: string | null;
  escalationOrgUnitId?: string | null;
  escalationOrgUnitCode?: string | null;
}

export interface SyntheticServiceImportSummary {
  categoriesImported: number;
  standardsImported: number;
  routingConfigsImported: number;
  requestsImported: number;
  asOf: string;
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isPgExclusionViolation(error: unknown, constraintHint: string): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  const metaCode = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }).meta
    ?.driverAdapterError?.cause?.originalCode;
  return (
    code === '23P01' ||
    metaCode === '23P01' ||
    error.message.includes(constraintHint) ||
    error.message.includes('exclusion constraint')
  );
}

const OPEN_SR_STATUSES: ServiceRequestStatus[] = [
  ServiceRequestStatus.open,
  ServiceRequestStatus.acknowledged,
  ServiceRequestStatus.assigned,
  ServiceRequestStatus.in_progress,
  ServiceRequestStatus.on_hold,
  ServiceRequestStatus.reopened,
];

/**
 * Tenant-scoped repository for Phase 4B Sprint 4 M360 Service Catalogue, Municipal Service Standards,
 * Departmental/Ward Routing Configurations, and Service Request Intelligence over `CanonicalServiceRequest`.
 *
 * Strictly requires `TenantTx` (forced PostgreSQL RLS, ADR-0015 / AGENTS.md C2) and sequential awaits.
 */
export class ServiceDeliveryRepository {
  async listCategories(
    tx: TenantTx,
    options: ListServiceCategoriesOptions = {},
  ): Promise<ServiceCategoryWithRelations[]> {
    const where: Prisma.ServiceCategoryWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.domain ? { domain: options.domain } : {}),
      ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
      ...(options.activeOnly ? { isActive: true } : {}),
      ...(options.search
        ? {
            OR: [
              { code: { contains: options.search.trim(), mode: 'insensitive' } },
              { name: { contains: options.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    return tx.db.serviceCategory.findMany({
      where,
      include: {
        parent: { select: { id: true, code: true, name: true } },
        defaultOrgUnit: { select: { id: true, code: true, name: true } },
        _count: { select: { children: true, standards: true, routingConfigs: true } },
      },
      orderBy: [{ domain: 'asc' }, { parentId: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }],
    });
  }

  async upsertCategory(
    tx: TenantTx,
    input: UpsertServiceCategoryRepoInput,
  ): Promise<ServiceCategoryWithRelations> {
    const parsed = ServiceCategoryInputSchema.parse({
      code: input.code,
      name: input.name,
      domain: input.domain,
      parentCode: input.parentCode ?? null,
      description: input.description ?? null,
      defaultPriority: input.defaultPriority,
      defaultOrgUnitCode: input.defaultOrgUnitCode ?? null,
      expectedRoutingDepartment: input.expectedRoutingDepartment ?? null,
      requiresCompletionEvidence: input.requiresCompletionEvidence,
      allowsMultipleWorkOrders: input.allowsMultipleWorkOrders,
      duplicateRadiusMeters: input.duplicateRadiusMeters,
      duplicateWindowHours: input.duplicateWindowHours,
      isActive: input.isActive,
      isSynthetic: input.isSynthetic,
    });

    let resolvedParentId: string | null = input.parentId ?? null;
    if (!resolvedParentId && parsed.parentCode) {
      const parent = await tx.db.serviceCategory.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: parsed.parentCode } },
        select: { id: true },
      });
      if (!parent) {
        throw new ServiceEntityNotFoundError(
          `Parent service category '${parsed.parentCode}' was not found in this tenant.`,
        );
      }
      resolvedParentId = parent.id;
    } else if (resolvedParentId) {
      const parent = await tx.db.serviceCategory.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: resolvedParentId } },
        select: { id: true, code: true },
      });
      if (!parent) {
        throw new ServiceEntityNotFoundError(
          `Parent service category '${resolvedParentId}' was not found in this tenant.`,
        );
      }
      if (parent.code === parsed.code) {
        throw new ServiceEntityNotFoundError('A service category cannot reference itself as parent.');
      }
    }

    let resolvedOrgUnitId: string | null = input.defaultOrgUnitId ?? null;
    if (!resolvedOrgUnitId && parsed.defaultOrgUnitCode) {
      const ou = await tx.db.orgUnit.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: parsed.defaultOrgUnitCode } },
        select: { id: true },
      });
      if (!ou) {
        throw new ServiceEntityNotFoundError(
          `Default OrgUnit '${parsed.defaultOrgUnitCode}' was not found in this tenant.`,
        );
      }
      resolvedOrgUnitId = ou.id;
    } else if (resolvedOrgUnitId) {
      const ou = await tx.db.orgUnit.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: resolvedOrgUnitId } },
        select: { id: true },
      });
      if (!ou) {
        throw new ServiceEntityNotFoundError(
          `Default OrgUnit '${resolvedOrgUnitId}' was not found in this tenant.`,
        );
      }
    }

    const existing = await tx.db.serviceCategory.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: parsed.code } },
      select: { id: true, version: true },
    });

    if (existing && resolvedParentId === existing.id) {
      throw new ServiceEntityNotFoundError('A service category cannot reference itself as parent.');
    }

    return tx.db.serviceCategory.upsert({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: parsed.code } },
      create: {
        municipalityId: tx.tenantId,
        parentId: resolvedParentId,
        code: parsed.code,
        name: parsed.name,
        domain: parsed.domain,
        description: parsed.description ?? null,
        defaultPriority: parsed.defaultPriority,
        defaultOrgUnitId: resolvedOrgUnitId,
        expectedRoutingDepartment: parsed.expectedRoutingDepartment ?? null,
        requiresCompletionEvidence: parsed.requiresCompletionEvidence,
        allowsMultipleWorkOrders: parsed.allowsMultipleWorkOrders,
        duplicateRadiusMeters: parsed.duplicateRadiusMeters,
        duplicateWindowHours: parsed.duplicateWindowHours,
        isActive: parsed.isActive,
        isSynthetic: parsed.isSynthetic,
      },
      update: {
        parentId: resolvedParentId,
        name: parsed.name,
        domain: parsed.domain,
        description: parsed.description ?? null,
        defaultPriority: parsed.defaultPriority,
        defaultOrgUnitId: resolvedOrgUnitId,
        expectedRoutingDepartment: parsed.expectedRoutingDepartment ?? null,
        requiresCompletionEvidence: parsed.requiresCompletionEvidence,
        allowsMultipleWorkOrders: parsed.allowsMultipleWorkOrders,
        duplicateRadiusMeters: parsed.duplicateRadiusMeters,
        duplicateWindowHours: parsed.duplicateWindowHours,
        isActive: parsed.isActive,
        isSynthetic: parsed.isSynthetic,
        version: { increment: 1 },
      },
      include: {
        parent: { select: { id: true, code: true, name: true } },
        defaultOrgUnit: { select: { id: true, code: true, name: true } },
        _count: { select: { children: true, standards: true, routingConfigs: true } },
      },
    });
  }

  async listStandards(
    tx: TenantTx,
    options: ListServiceStandardsOptions = {},
  ): Promise<ServiceStandardWithCategory[]> {
    const where: Prisma.ServiceStandardWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.serviceCategoryId ? { serviceCategoryId: options.serviceCategoryId } : {}),
      ...(options.priority ? { priority: options.priority } : {}),
      ...(options.activeOnly ? { isActive: true } : {}),
    };

    return tx.db.serviceStandard.findMany({
      where,
      include: {
        serviceCategory: { select: { id: true, code: true, name: true, domain: true } },
      },
      orderBy: [{ serviceCategory: { code: 'asc' } }, { priority: 'asc' }, { effectiveFrom: 'desc' }],
    });
  }

  async upsertStandard(
    tx: TenantTx,
    input: UpsertServiceStandardRepoInput,
  ): Promise<ServiceStandardWithCategory> {
    let category: { id: string; code: string } | null = null;
    if (input.serviceCategoryId) {
      category = await tx.db.serviceCategory.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.serviceCategoryId } },
        select: { id: true, code: true },
      });
    } else if (input.serviceCategoryCode) {
      category = await tx.db.serviceCategory.findUnique({
        where: {
          municipalityId_code: {
            municipalityId: tx.tenantId,
            code: input.serviceCategoryCode.trim().toUpperCase(),
          },
        },
        select: { id: true, code: true },
      });
    }
    if (!category) {
      throw new ServiceEntityNotFoundError(
        `ServiceCategory '${input.serviceCategoryCode ?? input.serviceCategoryId ?? 'unknown'}' was not found in this tenant.`,
      );
    }

    const parsed = ServiceStandardInputSchema.parse({
      standardCode: input.standardCode,
      name: input.name,
      serviceCategoryCode: category.code,
      priority: input.priority,
      acknowledgementTargetMinutes: input.acknowledgementTargetMinutes,
      responseTargetMinutes: input.responseTargetMinutes,
      resolutionTargetMinutes: input.resolutionTargetMinutes,
      staleThresholdHours: input.staleThresholdHours,
      clockMode: input.clockMode,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationTarget: input.isDemonstrationTarget,
      isActive: input.isActive,
      isSynthetic: input.isSynthetic,
    });

    // Domain-level overlap check before DB exclusion constraint (gives clear message + DB btree_gist backstops race)
    if (parsed.isActive) {
      const existingActive = await tx.db.serviceStandard.findMany({
        where: {
          municipalityId: tx.tenantId,
          serviceCategoryId: category.id,
          priority: parsed.priority,
          isActive: true,
          NOT: { standardCode: parsed.standardCode },
        },
        select: { standardCode: true, effectiveFrom: true, effectiveTo: true },
      });

      for (const other of existingActive) {
        const overlaps = doStandardWindowsOverlap(
          { effectiveFrom: parsed.effectiveFrom, effectiveTo: parsed.effectiveTo ?? null },
          {
            effectiveFrom: formatDateOnly(other.effectiveFrom),
            effectiveTo: other.effectiveTo ? formatDateOnly(other.effectiveTo) : null,
          },
        );
        if (overlaps) {
          throw new ServiceStandardOverlapError(
            `Active service standard '${parsed.standardCode}' overlaps existing active standard '${other.standardCode}' for category '${category.code}' and priority '${parsed.priority}'.`,
          );
        }
      }
    }

    const standardSha256 = computeServiceStandardSha256({
      standardCode: parsed.standardCode,
      serviceCategoryId: category.id,
      priority: parsed.priority,
      acknowledgementTargetMinutes: parsed.acknowledgementTargetMinutes,
      responseTargetMinutes: parsed.responseTargetMinutes,
      resolutionTargetMinutes: parsed.resolutionTargetMinutes,
      staleThresholdHours: parsed.staleThresholdHours,
      clockMode: parsed.clockMode,
      effectiveFrom: parsed.effectiveFrom,
      effectiveTo: parsed.effectiveTo ?? null,
      councilResolutionRef: parsed.councilResolutionRef ?? null,
      isDemonstrationTarget: parsed.isDemonstrationTarget,
    });

    try {
      return await tx.db.serviceStandard.upsert({
        where: {
          municipalityId_standardCode: {
            municipalityId: tx.tenantId,
            standardCode: parsed.standardCode,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          serviceCategoryId: category.id,
          standardCode: parsed.standardCode,
          name: parsed.name,
          priority: parsed.priority,
          acknowledgementTargetMinutes: parsed.acknowledgementTargetMinutes,
          responseTargetMinutes: parsed.responseTargetMinutes,
          resolutionTargetMinutes: parsed.resolutionTargetMinutes,
          staleThresholdHours: parsed.staleThresholdHours,
          clockMode: parsed.clockMode,
          effectiveFrom: toUtcDate(parsed.effectiveFrom),
          effectiveTo: parsed.effectiveTo ? toUtcDate(parsed.effectiveTo) : null,
          councilResolutionRef: parsed.councilResolutionRef ?? null,
          isDemonstrationTarget: parsed.isDemonstrationTarget,
          standardSha256,
          isActive: parsed.isActive,
          isSynthetic: parsed.isSynthetic,
        },
        update: {
          serviceCategoryId: category.id,
          name: parsed.name,
          priority: parsed.priority,
          acknowledgementTargetMinutes: parsed.acknowledgementTargetMinutes,
          responseTargetMinutes: parsed.responseTargetMinutes,
          resolutionTargetMinutes: parsed.resolutionTargetMinutes,
          staleThresholdHours: parsed.staleThresholdHours,
          clockMode: parsed.clockMode,
          effectiveFrom: toUtcDate(parsed.effectiveFrom),
          effectiveTo: parsed.effectiveTo ? toUtcDate(parsed.effectiveTo) : null,
          councilResolutionRef: parsed.councilResolutionRef ?? null,
          isDemonstrationTarget: parsed.isDemonstrationTarget,
          standardSha256,
          isActive: parsed.isActive,
          isSynthetic: parsed.isSynthetic,
          version: { increment: 1 },
        },
        include: {
          serviceCategory: { select: { id: true, code: true, name: true, domain: true } },
        },
      });
    } catch (error) {
      if (isPgExclusionViolation(error, 'svc_std_active_no_overlap')) {
        throw new ServiceStandardOverlapError(
          `Service standard '${parsed.standardCode}' overlaps an existing active standard for category '${category.code}' (${parsed.priority}).`,
        );
      }
      throw error;
    }
  }

  async listRoutingConfigs(
    tx: TenantTx,
    options: ListServiceRoutingConfigsOptions = {},
  ): Promise<ServiceRoutingConfigWithRelations[]> {
    const where: Prisma.ServiceRoutingConfigWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.serviceCategoryId ? { serviceCategoryId: options.serviceCategoryId } : {}),
      ...(options.geoAreaId ? { geoAreaId: options.geoAreaId } : {}),
      ...(options.activeOnly ? { isActive: true } : {}),
    };

    return tx.db.serviceRoutingConfig.findMany({
      where,
      include: {
        serviceCategory: { select: { id: true, code: true, name: true, domain: true } },
        geoArea: { select: { id: true, code: true, name: true, kind: true } },
        orgUnit: { select: { id: true, code: true, name: true, kind: true } },
        escalationOrgUnit: { select: { id: true, code: true, name: true, kind: true } },
      },
      orderBy: [{ routingCode: 'asc' }],
    });
  }

  async upsertRoutingConfig(
    tx: TenantTx,
    input: UpsertServiceRoutingConfigRepoInput,
  ): Promise<ServiceRoutingConfigWithRelations> {
    let category: { id: string; code: string } | null = null;
    if (input.serviceCategoryId) {
      category = await tx.db.serviceCategory.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.serviceCategoryId } },
        select: { id: true, code: true },
      });
    } else if (input.serviceCategoryCode) {
      category = await tx.db.serviceCategory.findUnique({
        where: {
          municipalityId_code: {
            municipalityId: tx.tenantId,
            code: input.serviceCategoryCode.trim().toUpperCase(),
          },
        },
        select: { id: true, code: true },
      });
    }
    if (!category) {
      throw new ServiceEntityNotFoundError(
        `ServiceCategory '${input.serviceCategoryCode ?? input.serviceCategoryId ?? 'unknown'}' was not found in this tenant.`,
      );
    }

    let orgUnit: { id: string; code: string } | null = null;
    if (input.orgUnitId) {
      orgUnit = await tx.db.orgUnit.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.orgUnitId } },
        select: { id: true, code: true },
      });
    } else if (input.orgUnitCode) {
      orgUnit = await tx.db.orgUnit.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.orgUnitCode.trim() } },
        select: { id: true, code: true },
      });
    }
    if (!orgUnit) {
      throw new ServiceEntityNotFoundError(
        `Responsible OrgUnit '${input.orgUnitCode ?? input.orgUnitId ?? 'unknown'}' was not found in this tenant.`,
      );
    }

    let resolvedGeoAreaId: string | null = input.geoAreaId ?? null;
    if (!resolvedGeoAreaId && input.geoAreaCode) {
      const geo = await tx.db.geoArea.findFirst({
        where: { municipalityId: tx.tenantId, code: input.geoAreaCode.trim() },
        select: { id: true },
      });
      if (!geo) {
        throw new ServiceEntityNotFoundError(`GeoArea '${input.geoAreaCode}' was not found in this tenant.`);
      }
      resolvedGeoAreaId = geo.id;
    } else if (resolvedGeoAreaId) {
      const geo = await tx.db.geoArea.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: resolvedGeoAreaId } },
        select: { id: true },
      });
      if (!geo) {
        throw new ServiceEntityNotFoundError(`GeoArea '${resolvedGeoAreaId}' was not found in this tenant.`);
      }
    }

    let resolvedEscOrgUnitId: string | null = input.escalationOrgUnitId ?? null;
    if (!resolvedEscOrgUnitId && input.escalationOrgUnitCode) {
      const esc = await tx.db.orgUnit.findUnique({
        where: {
          municipalityId_code: { municipalityId: tx.tenantId, code: input.escalationOrgUnitCode.trim() },
        },
        select: { id: true },
      });
      if (!esc) {
        throw new ServiceEntityNotFoundError(
          `Escalation OrgUnit '${input.escalationOrgUnitCode}' was not found in this tenant.`,
        );
      }
      resolvedEscOrgUnitId = esc.id;
    } else if (resolvedEscOrgUnitId) {
      const esc = await tx.db.orgUnit.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: resolvedEscOrgUnitId } },
        select: { id: true },
      });
      if (!esc) {
        throw new ServiceEntityNotFoundError(
          `Escalation OrgUnit '${resolvedEscOrgUnitId}' was not found in this tenant.`,
        );
      }
    }

    const parsed = ServiceRoutingConfigInputSchema.parse({
      routingCode: input.routingCode,
      serviceCategoryCode: category.code,
      geoAreaCode: input.geoAreaCode ?? null,
      priority: input.priority ?? null,
      orgUnitCode: orgUnit.code,
      responsibleDepartment: input.responsibleDepartment,
      escalationOrgUnitCode: input.escalationOrgUnitCode ?? null,
      autoRouteGroup: input.autoRouteGroup ?? null,
      notes: input.notes ?? null,
      isActive: input.isActive,
      isSynthetic: input.isSynthetic,
    });

    try {
      return await tx.db.serviceRoutingConfig.upsert({
        where: {
          municipalityId_routingCode: {
            municipalityId: tx.tenantId,
            routingCode: parsed.routingCode,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          routingCode: parsed.routingCode,
          serviceCategoryId: category.id,
          geoAreaId: resolvedGeoAreaId,
          priority: parsed.priority ?? null,
          orgUnitId: orgUnit.id,
          responsibleDepartment: parsed.responsibleDepartment,
          escalationOrgUnitId: resolvedEscOrgUnitId,
          autoRouteGroup: parsed.autoRouteGroup ?? null,
          notes: parsed.notes ?? null,
          isActive: parsed.isActive,
          isSynthetic: parsed.isSynthetic,
        },
        update: {
          serviceCategoryId: category.id,
          geoAreaId: resolvedGeoAreaId,
          priority: parsed.priority ?? null,
          orgUnitId: orgUnit.id,
          responsibleDepartment: parsed.responsibleDepartment,
          escalationOrgUnitId: resolvedEscOrgUnitId,
          autoRouteGroup: parsed.autoRouteGroup ?? null,
          notes: parsed.notes ?? null,
          isActive: parsed.isActive,
          isSynthetic: parsed.isSynthetic,
          version: { increment: 1 },
        },
        include: {
          serviceCategory: { select: { id: true, code: true, name: true, domain: true } },
          geoArea: { select: { id: true, code: true, name: true, kind: true } },
          orgUnit: { select: { id: true, code: true, name: true, kind: true } },
          escalationOrgUnit: { select: { id: true, code: true, name: true, kind: true } },
        },
      });
    } catch (error) {
      if (isPgExclusionViolation(error, 'svc_rte_active_scope_excl')) {
        throw new ServiceRoutingConflictError(
          `An active routing rule already exists for category '${category.code}' with the same geographic area and priority scope.`,
        );
      }
      throw error;
    }
  }

  async listServiceRequests(
    tx: TenantTx,
    options: ListServiceRequestsOptions,
  ): Promise<{
    rows: CanonicalServiceRequestWithRelations[];
    hasNextPage: boolean;
    totalCount: number;
  }> {
    const first = Math.min(Math.max(options.first, 1), 100);
    const baseWhere: Prisma.CanonicalServiceRequestWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.serviceCategory
        ? {
            OR: [
              { serviceCategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
              { serviceSubcategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(options.priority ? { priority: options.priority } : {}),
      ...(options.normalisedStatus ? { normalisedStatus: options.normalisedStatus } : {}),
      ...(options.openOnly ? { normalisedStatus: { in: OPEN_SR_STATUSES } } : {}),
      ...(options.department
        ? { department: { contains: options.department.trim(), mode: 'insensitive' } }
        : {}),
      ...(options.ward ? { ward: { contains: options.ward.trim(), mode: 'insensitive' } } : {}),
      ...(options.search
        ? {
            OR: [
              { externalReference: { contains: options.search.trim(), mode: 'insensitive' } },
              { serviceCategory: { contains: options.search.trim(), mode: 'insensitive' } },
              { serviceSubcategory: { contains: options.search.trim(), mode: 'insensitive' } },
              { department: { contains: options.search.trim(), mode: 'insensitive' } },
              { ward: { contains: options.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const totalCount = await tx.db.canonicalServiceRequest.count({ where: baseWhere });

    const pageWhere: Prisma.CanonicalServiceRequestWhereInput = options.afterExternalReference
      ? { AND: [baseWhere, { externalReference: { gt: options.afterExternalReference } }] }
      : baseWhere;

    const fetched = await tx.db.canonicalServiceRequest.findMany({
      where: pageWhere,
      include: {
        sourceSystem: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        geoArea: { select: { id: true, code: true, name: true } },
        _count: { select: { workOrders: true } },
      },
      orderBy: [{ externalReference: 'asc' }],
      take: first + 1,
    });

    const hasNextPage = fetched.length > first;
    const rows = hasNextPage ? fetched.slice(0, first) : fetched;
    return { rows, hasNextPage, totalCount };
  }

  async evaluateServiceRequestIntelligence(
    tx: TenantTx,
    options: {
      asOfIso?: string | null;
      serviceCategory?: string | null;
      ward?: string | null;
      department?: string | null;
      limit?: number | null;
    } = {},
  ): Promise<ServiceRequestIntelligenceReport> {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const limit = Math.min(Math.max(options.limit ?? 500, 1), 2000);

    // Sequential awaits on TenantTx (no concurrent queries on single transactional connection).
    const categoryRows = await tx.db.serviceCategory.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ code: 'asc' }],
    });
    const standardRows = await tx.db.serviceStandard.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ effectiveFrom: 'desc' }],
    });
    const routingRows = await tx.db.serviceRoutingConfig.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ routingCode: 'asc' }],
    });

    const reqWhere: Prisma.CanonicalServiceRequestWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.serviceCategory
        ? {
            OR: [
              { serviceCategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
              { serviceSubcategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(options.ward ? { ward: { contains: options.ward.trim(), mode: 'insensitive' } } : {}),
      ...(options.department
        ? { department: { contains: options.department.trim(), mode: 'insensitive' } }
        : {}),
    };

    const requestRows = await tx.db.canonicalServiceRequest.findMany({
      where: reqWhere,
      orderBy: [{ reportedAt: 'desc' }, { externalReference: 'asc' }],
      take: limit,
    });

    const categories: ServiceCategoryRecord[] = categoryRows.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      code: c.code,
      name: c.name,
      domain: c.domain,
      defaultPriority: c.defaultPriority,
      defaultOrgUnitId: c.defaultOrgUnitId,
      expectedRoutingDepartment: c.expectedRoutingDepartment,
      requiresCompletionEvidence: c.requiresCompletionEvidence,
      allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
      duplicateRadiusMeters: c.duplicateRadiusMeters,
      duplicateWindowHours: c.duplicateWindowHours,
      isActive: c.isActive,
    }));

    const standards: ServiceStandardRecord[] = standardRows.map((s) => ({
      id: s.id,
      standardCode: s.standardCode,
      name: s.name,
      serviceCategoryId: s.serviceCategoryId,
      priority: s.priority,
      acknowledgementTargetMinutes: s.acknowledgementTargetMinutes,
      responseTargetMinutes: s.responseTargetMinutes,
      resolutionTargetMinutes: s.resolutionTargetMinutes,
      staleThresholdHours: s.staleThresholdHours,
      clockMode: s.clockMode,
      effectiveFrom: formatDateOnly(s.effectiveFrom),
      effectiveTo: s.effectiveTo ? formatDateOnly(s.effectiveTo) : null,
      councilResolutionRef: s.councilResolutionRef,
      isDemonstrationTarget: s.isDemonstrationTarget,
      isActive: s.isActive,
    }));

    const routingConfigs: ServiceRoutingConfigRecord[] = routingRows.map((r) => ({
      id: r.id,
      routingCode: r.routingCode,
      serviceCategoryId: r.serviceCategoryId,
      geoAreaId: r.geoAreaId,
      priority: r.priority ?? null,
      orgUnitId: r.orgUnitId,
      responsibleDepartment: r.responsibleDepartment,
      escalationOrgUnitId: r.escalationOrgUnitId,
      autoRouteGroup: r.autoRouteGroup,
      isActive: r.isActive,
    }));

    const requests: ServiceRequestIntelligenceInput[] = requestRows.map((req) => ({
      id: req.id,
      externalReference: req.externalReference,
      serviceCategory: req.serviceCategory,
      serviceSubcategory: req.serviceSubcategory,
      priority: req.priority,
      normalisedStatus: req.normalisedStatus,
      orgUnitId: req.orgUnitId,
      department: req.department,
      geoAreaId: req.geoAreaId,
      ward: req.ward,
      region: req.region,
      assetReferenceId: req.assetReferenceId,
      latitude: req.latitude !== null ? Number(req.latitude.toString()) : null,
      longitude: req.longitude !== null ? Number(req.longitude.toString()) : null,
      reportedAt: req.reportedAt.toISOString(),
      sourceUpdatedAt: req.sourceUpdatedAt ? req.sourceUpdatedAt.toISOString() : null,
      resolvedAt: req.resolvedAt ? req.resolvedAt.toISOString() : null,
      lastSourceEventAt: req.lastSourceEventAt.toISOString(),
      isSynthetic: req.isSynthetic,
    }));

    return runServiceIntelligenceEngine({
      asOfIso,
      categories,
      standards,
      routingConfigs,
      requests,
    });
  }

  async getOverviewSummary(tx: TenantTx, asOfIso?: string | null): Promise<ServiceOverviewSummary> {
    const m = tx.tenantId;
    const totalCategories = await tx.db.serviceCategory.count({ where: { municipalityId: m } });
    const parentCategories = await tx.db.serviceCategory.count({
      where: { municipalityId: m, parentId: null },
    });
    const totalStandards = await tx.db.serviceStandard.count({ where: { municipalityId: m } });
    const activeStandards = await tx.db.serviceStandard.count({
      where: { municipalityId: m, isActive: true },
    });
    const demonstrationStandards = await tx.db.serviceStandard.count({
      where: { municipalityId: m, isActive: true, isDemonstrationTarget: true },
    });
    const totalRoutingConfigs = await tx.db.serviceRoutingConfig.count({ where: { municipalityId: m } });
    const activeRoutingConfigs = await tx.db.serviceRoutingConfig.count({
      where: { municipalityId: m, isActive: true },
    });
    const totalServiceRequests = await tx.db.canonicalServiceRequest.count({
      where: { municipalityId: m },
    });
    const syntheticCategoryCount = await tx.db.serviceCategory.count({
      where: { municipalityId: m, isSynthetic: true },
    });

    const intelligence = await this.evaluateServiceRequestIntelligence(tx, {
      asOfIso: asOfIso ?? null,
      limit: 2000,
    });

    return {
      totalCategories,
      parentCategories,
      subcategories: Math.max(0, totalCategories - parentCategories),
      totalStandards,
      activeStandards,
      demonstrationStandards,
      totalRoutingConfigs,
      activeRoutingConfigs,
      totalServiceRequests,
      openBacklogCount: intelligence.openBacklogCount,
      resolvedRequestCount: intelligence.resolvedCount,
      incorrectRoutingCount: intelligence.incorrectRoutingCount,
      potentialDuplicateClusterCount: intelligence.potentialDuplicateClusterCount,
      potentialDuplicateRequestCount: intelligence.potentialDuplicateCount,
      legitimateRepeatCount: intelligence.legitimateRepeatCount,
      staleRequestCount: intelligence.staleRequestCount,
      overdueIncidentCount: intelligence.overdueIncidentCount,
      reopenedIncidentCount: intelligence.reopenedIncidentCount,
      usesDemonstrationStandards: demonstrationStandards > 0 || intelligence.usesDemonstrationStandards,
      hasSyntheticData: syntheticCategoryCount > 0 || intelligence.containsSyntheticData,
      asOf: intelligence.asOf,
    };
  }

  /**
   * Idempotently imports a deterministic synthetic M360 Service Sprint 4 baseline dataset
   * (categories, standards, routing configs, and synthetic `CanonicalServiceRequest` records).
   * Re-running produces ZERO duplicates (verified by integration tests and live CLI).
   */
  async importSyntheticServiceBaseline(
    tx: TenantTx,
    dataset: SyntheticServiceDataset,
  ): Promise<SyntheticServiceImportSummary> {
    const m = tx.tenantId;

    // 1. Ensure synthetic CRM SourceSystem exists (reusing Phase 3 `synth-crm` when present)
    let crmSource = await tx.db.sourceSystem.findUnique({
      where: { municipalityId_code: { municipalityId: m, code: 'synth-crm' } },
      select: { id: true },
    });
    if (!crmSource) {
      crmSource = await tx.db.sourceSystem.create({
        data: {
          municipalityId: m,
          code: 'synth-crm',
          name: 'Synthetic Municipal CRM / Call Centre (Demo)',
          category: SourceSystemCategory.crm,
          vendor: 'Splitz Synthetic Simulator',
          productName: 'M360 Simulated CRM',
          environment: SourceSystemEnvironment.simulated,
          dataClassification: DataClassification.internal,
          status: SourceSystemStatus.active,
          isSynthetic: true,
        },
        select: { id: true },
      });
    }

    // 2. Load tenant OrgUnits and GeoAreas for code lookup (with safe fallback if a tenant uses custom codes)
    const orgUnits = await tx.db.orgUnit.findMany({
      where: { municipalityId: m },
      select: { id: true, code: true },
      orderBy: [{ code: 'asc' }],
    });
    const orgByCode = new Map(orgUnits.map((u) => [u.code, u.id]));
    const fallbackOrgId = orgUnits[0]?.id ?? null;

    const geoAreas = await tx.db.geoArea.findMany({
      where: { municipalityId: m },
      select: { id: true, code: true },
      orderBy: [{ code: 'asc' }],
    });
    const geoByCode = new Map(geoAreas.map((g) => [g.code, g.id]));

    // 3. Upsert parent categories first, then subcategories
    let categoriesImported = 0;
    const parents = dataset.categories.filter((c) => !c.parentCode);
    const children = dataset.categories.filter((c) => Boolean(c.parentCode));

    for (const cat of [...parents, ...children]) {
      const resolvedOrgId = cat.defaultOrgUnitCode
        ? (orgByCode.get(cat.defaultOrgUnitCode) ?? fallbackOrgId)
        : null;
      await this.upsertCategory(tx, {
        ...cat,
        defaultOrgUnitId: resolvedOrgId,
        defaultOrgUnitCode: null,
      });
      categoriesImported += 1;
    }

    // 4. Upsert demonstration ServiceStandards (effective-dated FY26/27)
    let standardsImported = 0;
    for (const std of dataset.standards) {
      await this.upsertStandard(tx, {
        ...std,
        serviceCategoryCode: std.serviceCategoryCode,
      });
      standardsImported += 1;
    }

    // 5. Upsert departmental/ward ServiceRoutingConfigs (only when tenant has at least one OrgUnit)
    let routingConfigsImported = 0;
    if (fallbackOrgId) {
      for (const rte of dataset.routingConfigs) {
        const resolvedOrgId = orgByCode.get(rte.orgUnitCode) ?? fallbackOrgId;
        const resolvedEscId = rte.escalationOrgUnitCode
          ? (orgByCode.get(rte.escalationOrgUnitCode) ?? null)
          : null;
        const resolvedGeoId = rte.geoAreaCode ? (geoByCode.get(rte.geoAreaCode) ?? null) : null;
        await this.upsertRoutingConfig(tx, {
          ...rte,
          serviceCategoryCode: rte.serviceCategoryCode,
          orgUnitId: resolvedOrgId,
          orgUnitCode: null,
          geoAreaId: resolvedGeoId,
          geoAreaCode: null,
          escalationOrgUnitId: resolvedEscId,
          escalationOrgUnitCode: null,
        });
        routingConfigsImported += 1;
      }
    }

    // 6. Upsert synthetic CanonicalServiceRequest rows (zero duplicates on replay via (muni, sourceSystem, externalRef))
    const lineageBatchId = randomUUID();
    let requestsImported = 0;
    for (const req of dataset.requests) {
      const resolvedOrgId = orgByCode.get(req.orgUnitCode) ?? fallbackOrgId;
      const resolvedGeoId = geoByCode.get(req.geoAreaCode) ?? null;
      await tx.db.canonicalServiceRequest.upsert({
        where: {
          municipalityId_sourceSystemId_externalReference: {
            municipalityId: m,
            sourceSystemId: crmSource.id,
            externalReference: req.externalReference,
          },
        },
        create: {
          municipalityId: m,
          sourceSystemId: crmSource.id,
          orgUnitId: resolvedOrgId,
          department: req.department,
          externalReference: req.externalReference,
          serviceCategory: req.serviceCategory,
          serviceSubcategory: req.serviceSubcategory,
          description: req.description,
          priority: req.priority,
          normalisedStatus: req.normalisedStatus,
          originalSourceStatus: req.originalSourceStatus,
          reportedAt: new Date(req.reportedAt),
          sourceUpdatedAt: new Date(req.sourceUpdatedAt),
          resolvedAt: req.resolvedAt ? new Date(req.resolvedAt) : null,
          lastSourceEventAt: new Date(req.lastSourceEventAt),
          latitude: new Prisma.Decimal(req.latitude.toFixed(7)),
          longitude: new Prisma.Decimal(req.longitude.toFixed(7)),
          ward: req.ward,
          region: req.region,
          geoAreaId: resolvedGeoId,
          lineageBatchId,
          sourceRecordRef: `synthetic-service-s4:${req.externalReference}`,
          extAttributesJson: {
            expectedScenarioTag: req.expectedScenarioTag,
            metroCode: dataset.metroCode,
            syntheticAsOf: dataset.asOfIso,
          },
          isSynthetic: true,
        },
        update: {
          orgUnitId: resolvedOrgId,
          department: req.department,
          serviceCategory: req.serviceCategory,
          serviceSubcategory: req.serviceSubcategory,
          description: req.description,
          priority: req.priority,
          normalisedStatus: req.normalisedStatus,
          originalSourceStatus: req.originalSourceStatus,
          reportedAt: new Date(req.reportedAt),
          sourceUpdatedAt: new Date(req.sourceUpdatedAt),
          resolvedAt: req.resolvedAt ? new Date(req.resolvedAt) : null,
          lastSourceEventAt: new Date(req.lastSourceEventAt),
          latitude: new Prisma.Decimal(req.latitude.toFixed(7)),
          longitude: new Prisma.Decimal(req.longitude.toFixed(7)),
          ward: req.ward,
          region: req.region,
          geoAreaId: resolvedGeoId,
          extAttributesJson: {
            expectedScenarioTag: req.expectedScenarioTag,
            metroCode: dataset.metroCode,
            syntheticAsOf: dataset.asOfIso,
          },
          isSynthetic: true,
        },
      });
      requestsImported += 1;
    }

    return {
      categoriesImported,
      standardsImported,
      routingConfigsImported,
      requestsImported,
      asOf: dataset.asOfIso,
    };
  }
}
