import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  ServiceDeliveryRepository,
  ServiceEntityNotFoundError,
  ServiceRoutingConflictError,
  ServiceStandardOverlapError,
  type CanonicalServiceRequestWithRelations,
  type ServiceCategoryWithRelations,
  type ServiceRoutingConfigWithRelations,
  type ServiceStandardWithCategory,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  generateSyntheticServiceDataset,
  SERVICE_METRO_CODES,
  type ServiceMetroCode,
} from '@m360/service-engine';
import { recordServiceOperation } from '@m360/telemetry';
import { ZodError } from 'zod';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ImportSyntheticServiceBaselineInput,
  ServiceCategoriesArgs,
  ServiceCategoryType,
  ServiceOverviewType,
  ServiceRequestIntelligenceArgs,
  ServiceRequestIntelligenceReportType,
  ServiceRequestRecordType,
  ServiceRequestsArgs,
  ServiceRoutingConfigsArgs,
  ServiceRoutingConfigType,
  ServiceStandardsArgs,
  ServiceStandardType,
  ServiceSyntheticImportResultType,
  UpsertServiceCategoryInput,
  UpsertServiceRoutingConfigInput,
  UpsertServiceStandardInput,
} from './service.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function mapCategory(row: ServiceCategoryWithRelations): ServiceCategoryType {
  return {
    id: row.id,
    parentId: row.parentId,
    parentCode: row.parent?.code ?? null,
    parentName: row.parent?.name ?? null,
    code: row.code,
    name: row.name,
    domain: row.domain,
    description: row.description,
    defaultPriority: row.defaultPriority,
    defaultOrgUnitId: row.defaultOrgUnitId,
    defaultOrgUnitCode: row.defaultOrgUnit?.code ?? null,
    defaultOrgUnitName: row.defaultOrgUnit?.name ?? null,
    expectedRoutingDepartment: row.expectedRoutingDepartment,
    requiresCompletionEvidence: row.requiresCompletionEvidence,
    allowsMultipleWorkOrders: row.allowsMultipleWorkOrders,
    duplicateRadiusMeters: row.duplicateRadiusMeters,
    duplicateWindowHours: row.duplicateWindowHours,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    version: row.version,
    childCount: row._count.children,
    standardCount: row._count.standards,
    routingConfigCount: row._count.routingConfigs,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStandard(row: ServiceStandardWithCategory): ServiceStandardType {
  return {
    id: row.id,
    serviceCategoryId: row.serviceCategoryId,
    serviceCategoryCode: row.serviceCategory.code,
    serviceCategoryName: row.serviceCategory.name,
    serviceCategoryDomain: row.serviceCategory.domain,
    standardCode: row.standardCode,
    name: row.name,
    priority: row.priority,
    acknowledgementTargetMinutes: row.acknowledgementTargetMinutes,
    responseTargetMinutes: row.responseTargetMinutes,
    resolutionTargetMinutes: row.resolutionTargetMinutes,
    staleThresholdHours: row.staleThresholdHours,
    clockMode: row.clockMode,
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
    councilResolutionRef: row.councilResolutionRef,
    isDemonstrationTarget: row.isDemonstrationTarget,
    standardSha256: row.standardSha256,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRoutingConfig(row: ServiceRoutingConfigWithRelations): ServiceRoutingConfigType {
  return {
    id: row.id,
    routingCode: row.routingCode,
    serviceCategoryId: row.serviceCategoryId,
    serviceCategoryCode: row.serviceCategory.code,
    serviceCategoryName: row.serviceCategory.name,
    serviceCategoryDomain: row.serviceCategory.domain,
    geoAreaId: row.geoAreaId,
    geoAreaCode: row.geoArea?.code ?? null,
    geoAreaName: row.geoArea?.name ?? null,
    priority: row.priority,
    orgUnitId: row.orgUnitId,
    orgUnitCode: row.orgUnit.code,
    orgUnitName: row.orgUnit.name,
    responsibleDepartment: row.responsibleDepartment,
    escalationOrgUnitId: row.escalationOrgUnitId,
    escalationOrgUnitCode: row.escalationOrgUnit?.code ?? null,
    escalationOrgUnitName: row.escalationOrgUnit?.name ?? null,
    autoRouteGroup: row.autoRouteGroup,
    notes: row.notes,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapServiceRequest(row: CanonicalServiceRequestWithRelations): ServiceRequestRecordType {
  return {
    id: row.id,
    externalReference: row.externalReference,
    sourceSystemCode: row.sourceSystem.code,
    sourceSystemName: row.sourceSystem.name,
    serviceCategory: row.serviceCategory,
    serviceSubcategory: row.serviceSubcategory,
    description: row.description,
    priority: row.priority,
    normalisedStatus: row.normalisedStatus,
    originalSourceStatus: row.originalSourceStatus,
    orgUnitId: row.orgUnitId,
    orgUnitCode: row.orgUnit?.code ?? null,
    department: row.department,
    geoAreaId: row.geoAreaId,
    geoAreaCode: row.geoArea?.code ?? null,
    ward: row.ward,
    region: row.region,
    latitude: row.latitude !== null ? Number(row.latitude.toString()) : null,
    longitude: row.longitude !== null ? Number(row.longitude.toString()) : null,
    reportedAt: row.reportedAt,
    sourceUpdatedAt: row.sourceUpdatedAt,
    resolvedAt: row.resolvedAt,
    lastSourceEventAt: row.lastSourceEventAt,
    workOrderCount: row._count.workOrders,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function translateServiceDomainError(err: unknown): never {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    throw m360Error(M360ErrorCode.BadUserInput, `Invalid M360 Service input: ${details}`);
  }
  if (err instanceof ServiceEntityNotFoundError) {
    throw m360Error(M360ErrorCode.NotFound, err.message);
  }
  if (err instanceof ServiceStandardOverlapError || err instanceof ServiceRoutingConflictError) {
    throw m360Error(M360ErrorCode.Conflict, err.message);
  }
  throw err;
}

@Injectable()
export class ServiceDeliveryService {
  private readonly repo = new ServiceDeliveryRepository();
  private readonly audit = new AuditRepository();
  private readonly idempotency = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async getOverview(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    asOf?: string | null,
  ): Promise<ServiceOverviewType> {
    if (!ability.can('read', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Service overviews.');
    }
    const start = Date.now();
    try {
      const summary = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.getOverviewSummary(tx, asOf ?? null),
      );
      recordServiceOperation({ operation: 'overview', outcome: 'ok', durationMs: Date.now() - start });
      return summary;
    } catch (err) {
      recordServiceOperation({ operation: 'overview', outcome: 'error', durationMs: Date.now() - start });
      throw err;
    }
  }

  async listCategories(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceCategoriesArgs,
  ): Promise<ServiceCategoryType[]> {
    if (!ability.can('read', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view service categories.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listCategories(tx, {
        domain: args.domain ?? null,
        ...(args.parentId ? { parentId: args.parentId } : {}),
        activeOnly: args.activeOnly,
        search: args.search ?? null,
      }),
    );
    recordServiceOperation({ operation: 'list_categories', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapCategory);
  }

  async upsertCategory(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertServiceCategoryInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceCategoryType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage service categories.');
    }
    if (input.isSynthetic && (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records are prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const start = Date.now();
    const plainPayload = {
      code: input.code,
      name: input.name,
      domain: input.domain,
      parentId: input.parentId ?? null,
      parentCode: input.parentCode ?? null,
      description: input.description ?? null,
      defaultPriority: input.defaultPriority,
      defaultOrgUnitId: input.defaultOrgUnitId ?? null,
      defaultOrgUnitCode: input.defaultOrgUnitCode ?? null,
      expectedRoutingDepartment: input.expectedRoutingDepartment ?? null,
      requiresCompletionEvidence: input.requiresCompletionEvidence,
      allowsMultipleWorkOrders: input.allowsMultipleWorkOrders,
      duplicateRadiusMeters: input.duplicateRadiusMeters,
      duplicateWindowHours: input.duplicateWindowHours,
      isActive: input.isActive,
      isSynthetic: input.isSynthetic,
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const requestHash = computeRequestHash('upsertServiceCategory', plainPayload);
          const decision = await this.idempotency.begin(tx, idempotencyKey, requestHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            return {
              ...cached,
              createdAt: new Date(String(cached['createdAt'])),
              updatedAt: new Date(String(cached['updatedAt'])),
            } as unknown as ServiceCategoryType;
          }
        }

        const saved = await this.repo.upsertCategory(tx, plainPayload);
        const mapped = mapCategory(saved);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'service.category.upsert',
          objectType: 'ServiceCategory',
          objectId: saved.id,
          correlationId: correlationId ?? 'service-category-upsert',
          diff: {
            code: saved.code,
            domain: saved.domain,
            parentId: saved.parentId,
            isActive: saved.isActive,
            version: saved.version,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });
      recordServiceOperation({ operation: 'upsert_category', outcome: 'ok', durationMs: Date.now() - start });
      return result;
    } catch (err) {
      recordServiceOperation({
        operation: 'upsert_category',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateServiceDomainError(err);
    }
  }

  async listStandards(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceStandardsArgs,
  ): Promise<ServiceStandardType[]> {
    if (!ability.can('read', 'ServiceStandard')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view municipal service standards.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listStandards(tx, {
        serviceCategoryId: args.serviceCategoryId ?? null,
        priority: args.priority ?? null,
        activeOnly: args.activeOnly,
      }),
    );
    recordServiceOperation({ operation: 'list_standards', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapStandard);
  }

  async upsertStandard(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertServiceStandardInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceStandardType> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to manage municipal service standards.',
      );
    }
    if (input.isSynthetic && (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records are prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }
    if (!input.isDemonstrationTarget && !input.councilResolutionRef?.trim()) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Official (non-demonstration) service standards require a councilResolutionRef citation (AGENTS.md C9).',
      );
    }

    const start = Date.now();
    const plainPayload = {
      standardCode: input.standardCode,
      name: input.name,
      serviceCategoryId: input.serviceCategoryId ?? null,
      serviceCategoryCode: input.serviceCategoryCode ?? null,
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
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const requestHash = computeRequestHash('upsertServiceStandard', plainPayload);
          const decision = await this.idempotency.begin(tx, idempotencyKey, requestHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            return {
              ...cached,
              createdAt: new Date(String(cached['createdAt'])),
              updatedAt: new Date(String(cached['updatedAt'])),
            } as unknown as ServiceStandardType;
          }
        }

        const saved = await this.repo.upsertStandard(tx, plainPayload);
        const mapped = mapStandard(saved);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'service.standard.upsert',
          objectType: 'ServiceStandard',
          objectId: saved.id,
          correlationId: correlationId ?? 'service-standard-upsert',
          diff: {
            standardCode: saved.standardCode,
            serviceCategoryCode: saved.serviceCategory.code,
            priority: saved.priority,
            resolutionTargetMinutes: saved.resolutionTargetMinutes,
            effectiveFrom: mapped.effectiveFrom,
            effectiveTo: mapped.effectiveTo,
            isDemonstrationTarget: saved.isDemonstrationTarget,
            version: saved.version,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });
      recordServiceOperation({ operation: 'upsert_standard', outcome: 'ok', durationMs: Date.now() - start });
      return result;
    } catch (err) {
      recordServiceOperation({
        operation: 'upsert_standard',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateServiceDomainError(err);
    }
  }

  async listRoutingConfigs(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceRoutingConfigsArgs,
  ): Promise<ServiceRoutingConfigType[]> {
    if (!ability.can('read', 'ServiceCategory')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view departmental routing configs.',
      );
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listRoutingConfigs(tx, {
        serviceCategoryId: args.serviceCategoryId ?? null,
        geoAreaId: args.geoAreaId ?? null,
        activeOnly: args.activeOnly,
      }),
    );
    recordServiceOperation({ operation: 'list_routing', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapRoutingConfig);
  }

  async upsertRoutingConfig(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertServiceRoutingConfigInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceRoutingConfigType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to manage departmental routing configs.',
      );
    }
    if (input.isSynthetic && (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records are prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const start = Date.now();
    const plainPayload = {
      routingCode: input.routingCode,
      serviceCategoryId: input.serviceCategoryId ?? null,
      serviceCategoryCode: input.serviceCategoryCode ?? null,
      geoAreaId: input.geoAreaId ?? null,
      geoAreaCode: input.geoAreaCode ?? null,
      priority: input.priority ?? null,
      orgUnitId: input.orgUnitId ?? null,
      orgUnitCode: input.orgUnitCode ?? null,
      responsibleDepartment: input.responsibleDepartment,
      escalationOrgUnitId: input.escalationOrgUnitId ?? null,
      escalationOrgUnitCode: input.escalationOrgUnitCode ?? null,
      autoRouteGroup: input.autoRouteGroup ?? null,
      notes: input.notes ?? null,
      isActive: input.isActive,
      isSynthetic: input.isSynthetic,
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const requestHash = computeRequestHash('upsertServiceRoutingConfig', plainPayload);
          const decision = await this.idempotency.begin(tx, idempotencyKey, requestHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            return {
              ...cached,
              createdAt: new Date(String(cached['createdAt'])),
              updatedAt: new Date(String(cached['updatedAt'])),
            } as unknown as ServiceRoutingConfigType;
          }
        }

        const saved = await this.repo.upsertRoutingConfig(tx, plainPayload);
        const mapped = mapRoutingConfig(saved);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'service.routing_config.upsert',
          objectType: 'ServiceRoutingConfig',
          objectId: saved.id,
          correlationId: correlationId ?? 'service-routing-upsert',
          diff: {
            routingCode: saved.routingCode,
            serviceCategoryCode: saved.serviceCategory.code,
            orgUnitCode: saved.orgUnit.code,
            responsibleDepartment: saved.responsibleDepartment,
            geoAreaCode: saved.geoArea?.code ?? null,
            priority: saved.priority,
            version: saved.version,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });
      recordServiceOperation({ operation: 'upsert_routing', outcome: 'ok', durationMs: Date.now() - start });
      return result;
    } catch (err) {
      recordServiceOperation({
        operation: 'upsert_routing',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateServiceDomainError(err);
    }
  }

  async listServiceRequests(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceRequestsArgs,
  ): Promise<Connection<ServiceRequestRecordType>> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view municipal service requests.');
    }

    const start = Date.now();
    const afterExternalReference = args.after ? decodeCursor(args.after) : null;
    const { rows, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listServiceRequests(tx, {
        first: args.first,
        afterExternalReference,
        search: args.search ?? null,
        serviceCategory: args.serviceCategory ?? null,
        priority: args.priority ?? null,
        normalisedStatus: args.normalisedStatus ?? null,
        department: args.department ?? null,
        ward: args.ward ?? null,
        openOnly: args.openOnly,
      }),
    );

    const edges = rows.map((row) => ({
      cursor: encodeCursor(row.externalReference),
      node: mapServiceRequest(row),
    }));
    const endCursor = edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null;

    recordServiceOperation({ operation: 'list_requests', outcome: 'ok', durationMs: Date.now() - start });
    return {
      edges,
      pageInfo: { hasNextPage, endCursor },
    };
  }

  async getServiceRequestIntelligence(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceRequestIntelligenceArgs,
  ): Promise<ServiceRequestIntelligenceReportType> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to run service request intelligence.');
    }
    const start = Date.now();
    try {
      const report = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.evaluateServiceRequestIntelligence(tx, {
          asOfIso: args.asOf ?? null,
          serviceCategory: args.serviceCategory ?? null,
          ward: args.ward ?? null,
          department: args.department ?? null,
          limit: args.limit,
        }),
      );
      recordServiceOperation({
        operation: 'evaluate_intelligence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return report;
    } catch (err) {
      recordServiceOperation({
        operation: 'evaluate_intelligence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async importSyntheticBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticServiceBaselineInput,
    correlationId?: string,
  ): Promise<ServiceSyntheticImportResultType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to import synthetic M360 Service data.',
      );
    }
    if (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data import is strictly prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const rawMetro = (input.metroCode ?? tenant.demarcationCode).trim().toUpperCase();
    const metroCode: ServiceMetroCode = (SERVICE_METRO_CODES as readonly string[]).includes(rawMetro)
      ? (rawMetro as ServiceMetroCode)
      : 'NMA';

    const start = Date.now();
    const dataset = generateSyntheticServiceDataset(metroCode, input.asOf ?? undefined);

    const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
      const res = await this.repo.importSyntheticServiceBaseline(tx, dataset);
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.synthetic_baseline.import',
        objectType: 'ServiceCategory',
        objectId: tx.tenantId,
        correlationId: correlationId ?? 'service-import-synthetic',
        diff: {
          metroCode,
          categoriesImported: res.categoriesImported,
          standardsImported: res.standardsImported,
          routingConfigsImported: res.routingConfigsImported,
          requestsImported: res.requestsImported,
          isSynthetic: true,
        },
      });
      return res;
    });

    recordServiceOperation({ operation: 'import_synthetic', outcome: 'ok', durationMs: Date.now() - start });
    return {
      metroCode,
      ...summary,
      isSynthetic: true,
    };
  }
}
