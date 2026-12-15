import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import {
  AssetOperationalStatus,
  CanonicalDataRepository,
  CanonicalEntityType,
  CanonicalPriority,
  ServiceRequestStatus,
  WorkOrderStatus,
  type CanonicalAssetReference,
  type CanonicalServiceEvent,
  type CanonicalServiceRequest,
  type CanonicalWorkOrder,
  type TenantLookupSnapshot,
  type TenantTx,
} from '@m360/database';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';

import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CanonicalAssetReferencesArgs,
  CanonicalAssetReferenceType,
  CanonicalServiceEventsArgs,
  CanonicalServiceEventType,
  CanonicalServiceRequestsArgs,
  CanonicalServiceRequestType,
  CanonicalWorkOrdersArgs,
  CanonicalWorkOrderType,
} from './connect-sprint2.types.js';

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function dateOrNull(v: unknown): Date | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function strArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  }
  if (typeof v === 'string' && v.trim().length > 0) return [v.trim()];
  return [];
}

function decToNumOrNull(v: { toString(): string } | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v.toString());
  return Number.isFinite(n) ? n : null;
}

function mapSr(r: CanonicalServiceRequest): CanonicalServiceRequestType {
  return {
    id: r.id,
    sourceSystemId: r.sourceSystemId,
    orgUnitId: r.orgUnitId,
    municipalEntity: r.municipalEntity,
    department: r.department,
    externalReference: r.externalReference,
    serviceCategory: r.serviceCategory,
    serviceSubcategory: r.serviceSubcategory,
    description: r.description,
    priority: r.priority,
    normalisedStatus: r.normalisedStatus,
    originalSourceStatus: r.originalSourceStatus,
    reportedAt: r.reportedAt,
    sourceUpdatedAt: r.sourceUpdatedAt,
    resolvedAt: r.resolvedAt,
    latitude: decToNumOrNull(r.latitude),
    longitude: decToNumOrNull(r.longitude),
    ward: r.ward,
    region: r.region,
    lineageBatchId: r.lineageBatchId,
    sourceRecordRef: r.sourceRecordRef,
    isSynthetic: r.isSynthetic,
    recordVersion: r.recordVersion,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function mapWo(r: CanonicalWorkOrder): CanonicalWorkOrderType {
  return {
    id: r.id,
    sourceSystemId: r.sourceSystemId,
    externalWorkOrderRef: r.externalWorkOrderRef,
    serviceRequestId: r.serviceRequestId,
    relatedServiceRequestRefs: r.relatedServiceRequestRefs,
    assetReferenceId: r.assetReferenceId,
    responsibleDepartment: r.responsibleDepartment,
    assignedTeamRef: r.assignedTeamRef,
    workCategory: r.workCategory,
    priority: r.priority,
    normalisedStatus: r.normalisedStatus,
    originalSourceStatus: r.originalSourceStatus,
    scheduledAt: r.scheduledAt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    sourceUpdatedAt: r.sourceUpdatedAt,
    resolutionSummary: r.resolutionSummary,
    completionEvidenceRefs: r.completionEvidenceRefs,
    lineageBatchId: r.lineageBatchId,
    sourceRecordRef: r.sourceRecordRef,
    isSynthetic: r.isSynthetic,
    recordVersion: r.recordVersion,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function mapAsset(r: CanonicalAssetReference): CanonicalAssetReferenceType {
  return {
    id: r.id,
    sourceSystemId: r.sourceSystemId,
    externalAssetRef: r.externalAssetRef,
    assetCategory: r.assetCategory,
    assetName: r.assetName,
    locationDescription: r.locationDescription,
    latitude: decToNumOrNull(r.latitude),
    longitude: decToNumOrNull(r.longitude),
    ward: r.ward,
    region: r.region,
    responsibleDepartment: r.responsibleDepartment,
    operationalStatus: r.operationalStatus,
    lineageBatchId: r.lineageBatchId,
    sourceRecordRef: r.sourceRecordRef,
    isSynthetic: r.isSynthetic,
    recordVersion: r.recordVersion,
    updatedAt: r.updatedAt,
  };
}

function mapEvent(r: CanonicalServiceEvent): CanonicalServiceEventType {
  return {
    id: r.id,
    entityType: r.canonicalEntityType,
    canonicalEntityId: r.canonicalEntityId,
    eventType: r.eventType,
    previousStatus: r.previousStatus,
    newStatus: r.newStatus,
    sourceEventAt: r.sourceEventAt,
    ingestedAt: r.ingestedAt,
    processedAt: r.processedAt,
    sourceReference: r.sourceReference,
    eventVersion: r.eventVersion,
    outOfOrderIgnored: r.outOfOrderIgnored,
    isReopening: r.isReopening,
    isStatusReversal: r.isStatusReversal,
    isSynthetic: r.isSynthetic,
  };
}

const VALID_PRIORITIES = new Set<string>(Object.values(CanonicalPriority));
const VALID_SR_STATUSES = new Set<string>(Object.values(ServiceRequestStatus));
const VALID_WO_STATUSES = new Set<string>(Object.values(WorkOrderStatus));
const VALID_ASSET_STATUSES = new Set<string>(Object.values(AssetOperationalStatus));

function toPriority(v: unknown): CanonicalPriority {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return VALID_PRIORITIES.has(s) ? (s as CanonicalPriority) : CanonicalPriority.medium;
}

function toSrStatus(v: unknown): ServiceRequestStatus {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return VALID_SR_STATUSES.has(s) ? (s as ServiceRequestStatus) : ServiceRequestStatus.open;
}

function toWoStatus(v: unknown): WorkOrderStatus {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return VALID_WO_STATUSES.has(s) ? (s as WorkOrderStatus) : WorkOrderStatus.created;
}

function toAssetStatus(v: unknown): AssetOperationalStatus {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return VALID_ASSET_STATUSES.has(s) ? (s as AssetOperationalStatus) : AssetOperationalStatus.active;
}

/**
 * Application service for querying and persisting Silver Canonical Municipal entities
 * (`CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent`).
 */
@Injectable()
export class CanonicalDataService {
  private readonly canonicalRepo = new CanonicalDataRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listServiceRequests(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: CanonicalServiceRequestsArgs,
  ): Promise<Connection<CanonicalServiceRequestType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.canonicalRepo.listServiceRequests(tx, {
        ...(args.status ? { status: args.status } : {}),
        ...(args.serviceCategory ? { serviceCategory: args.serviceCategory } : {}),
        ...(args.ward ? { ward: args.ward } : {}),
        ...(afterId ? { afterId } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({ cursor: encodeCursor(r.id), node: mapSr(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async listWorkOrders(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: CanonicalWorkOrdersArgs,
  ): Promise<Connection<CanonicalWorkOrderType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.canonicalRepo.listWorkOrders(tx, {
        ...(args.status ? { status: args.status } : {}),
        ...(args.serviceRequestId ? { serviceRequestId: args.serviceRequestId } : {}),
        ...(afterId ? { afterId } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({ cursor: encodeCursor(r.id), node: mapWo(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async listAssetReferences(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: CanonicalAssetReferencesArgs,
  ): Promise<Connection<CanonicalAssetReferenceType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.canonicalRepo.listAssetReferences(tx, {
        ...(args.assetCategory ? { assetCategory: args.assetCategory } : {}),
        ...(args.operationalStatus ? { operationalStatus: args.operationalStatus } : {}),
        ...(afterId ? { afterId } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({ cursor: encodeCursor(r.id), node: mapAsset(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async listServiceEvents(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: CanonicalServiceEventsArgs,
  ): Promise<Connection<CanonicalServiceEventType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.canonicalRepo.listServiceEvents(tx, {
        ...(args.entityType ? { entityType: args.entityType } : {}),
        ...(args.canonicalEntityId ? { canonicalEntityId: args.canonicalEntityId } : {}),
        ...(afterId ? { afterId } : {}),
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({ cursor: encodeCursor(r.id), node: mapEvent(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  /**
   * Reusable transactional Silver upsert helper used during controlled rejected-record reprocessing.
   */
  async upsertMappedRecordInTx(
    tx: TenantTx,
    params: {
      targetEntity: CanonicalEntityType;
      sourceSystemId: string;
      mapped: Record<string, unknown>;
      rawPayload: Record<string, unknown>;
      lineageBatchId: string;
      sourceRecordRef: string;
      bronzeStorageKey: string;
      schemaVersionId?: string | null;
      mappingVersionId?: string | null;
      lookups: TenantLookupSnapshot;
      isSynthetic: boolean;
    },
  ): Promise<{ canonicalEntityId: string; outOfOrderIgnored: boolean; isReopening: boolean }> {
    const payloadSha256 = createHash('sha256').update(JSON.stringify(params.rawPayload)).digest('hex');
    const m = params.mapped;

    if (params.targetEntity === CanonicalEntityType.service_request) {
      const extRef = strOrNull(m['externalReference']) ?? params.sourceRecordRef;
      const reportedAt = dateOrNull(m['reportedAt']) ?? new Date();
      const assetRefKey = strOrNull(m['assetReferenceRef']);
      const assetReferenceId =
        strOrNull(m['assetReferenceId']) ??
        (assetRefKey ? (params.lookups.assetIdsByRef[assetRefKey] ?? null) : null);

      const outcome = await this.canonicalRepo.upsertServiceRequestWithLineage(tx, {
        sourceSystemId: params.sourceSystemId,
        orgUnitId: strOrNull(m['orgUnitId']),
        municipalEntity: strOrNull(m['municipalEntity']),
        department: strOrNull(m['department']),
        externalReference: extRef,
        serviceCategory: strOrNull(m['serviceCategory']) ?? 'general',
        serviceSubcategory: strOrNull(m['serviceSubcategory']),
        description: strOrNull(m['description']),
        priority: toPriority(m['priority']),
        normalisedStatus: toSrStatus(m['normalisedStatus']),
        originalSourceStatus: strOrNull(m['originalSourceStatus']),
        reportedAt,
        sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
        resolvedAt: dateOrNull(m['resolvedAt']),
        latitude: numOrNull(m['latitude']),
        longitude: numOrNull(m['longitude']),
        ward: strOrNull(m['ward']),
        region: strOrNull(m['region']),
        geoAreaId: strOrNull(m['geoAreaId']),
        assetReferenceId,
        approvalRef: strOrNull(m['approvalRef']),
        explicitReversal: m['explicitReversal'] === true,
        lineageBatchId: params.lineageBatchId,
        schemaVersionId: params.schemaVersionId ?? null,
        mappingVersionId: params.mappingVersionId ?? null,
        sourceRecordRef: params.sourceRecordRef,
        payloadSha256,
        bronzeStorageKey: params.bronzeStorageKey,
        isSynthetic: params.isSynthetic,
      });
      return {
        canonicalEntityId: outcome.record.id,
        outOfOrderIgnored: outcome.outOfOrderIgnored,
        isReopening: outcome.isReopening,
      };
    }

    if (params.targetEntity === CanonicalEntityType.work_order) {
      const extRef = strOrNull(m['externalWorkOrderRef']) ?? params.sourceRecordRef;
      const relatedRefs = strArray(m['relatedServiceRequestRefs']);
      const primarySrRef = strOrNull(m['relatedServiceRequestRef']) ?? relatedRefs[0] ?? null;
      const allRelated =
        primarySrRef && !relatedRefs.includes(primarySrRef) ? [primarySrRef, ...relatedRefs] : relatedRefs;
      const serviceRequestId =
        strOrNull(m['serviceRequestId']) ??
        (primarySrRef ? (params.lookups.serviceRequestIdsByRef[primarySrRef] ?? null) : null);
      const assetRefKey = strOrNull(m['assetReferenceRef']);
      const assetReferenceId =
        strOrNull(m['assetReferenceId']) ??
        (assetRefKey ? (params.lookups.assetIdsByRef[assetRefKey] ?? null) : null);

      const outcome = await this.canonicalRepo.upsertWorkOrderWithLineage(tx, {
        sourceSystemId: params.sourceSystemId,
        externalWorkOrderRef: extRef,
        serviceRequestId,
        relatedServiceRequestRefs: allRelated,
        assetReferenceId,
        orgUnitId: strOrNull(m['orgUnitId']),
        responsibleDepartment: strOrNull(m['responsibleDepartment']),
        assignedTeamRef: strOrNull(m['assignedTeamRef']),
        workCategory: strOrNull(m['workCategory']) ?? 'general',
        priority: toPriority(m['priority']),
        normalisedStatus: toWoStatus(m['normalisedStatus']),
        originalSourceStatus: strOrNull(m['originalSourceStatus']),
        scheduledAt: dateOrNull(m['scheduledAt']),
        startedAt: dateOrNull(m['startedAt']),
        completedAt: dateOrNull(m['completedAt']),
        sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
        resolutionSummary: strOrNull(m['resolutionSummary']),
        completionEvidenceRefs: strArray(m['completionEvidenceRefs']),
        approvalRef: strOrNull(m['approvalRef']),
        explicitReversal: m['explicitReversal'] === true,
        lineageBatchId: params.lineageBatchId,
        schemaVersionId: params.schemaVersionId ?? null,
        mappingVersionId: params.mappingVersionId ?? null,
        sourceRecordRef: params.sourceRecordRef,
        payloadSha256,
        bronzeStorageKey: params.bronzeStorageKey,
        isSynthetic: params.isSynthetic,
      });
      return {
        canonicalEntityId: outcome.record.id,
        outOfOrderIgnored: outcome.outOfOrderIgnored,
        isReopening: outcome.isReopening,
      };
    }

    const extAssetRef = strOrNull(m['externalAssetRef']) ?? params.sourceRecordRef;
    const outcome = await this.canonicalRepo.upsertAssetReferenceWithLineage(tx, {
      sourceSystemId: params.sourceSystemId,
      externalAssetRef: extAssetRef,
      assetCategory: strOrNull(m['assetCategory']) ?? 'general',
      assetName: strOrNull(m['assetName']) ?? extAssetRef,
      locationDescription: strOrNull(m['locationDescription']),
      latitude: numOrNull(m['latitude']),
      longitude: numOrNull(m['longitude']),
      ward: strOrNull(m['ward']),
      region: strOrNull(m['region']),
      geoAreaId: strOrNull(m['geoAreaId']),
      orgUnitId: strOrNull(m['orgUnitId']),
      responsibleDepartment: strOrNull(m['responsibleDepartment']),
      operationalStatus: toAssetStatus(m['operationalStatus']),
      sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
      lineageBatchId: params.lineageBatchId,
      schemaVersionId: params.schemaVersionId ?? null,
      mappingVersionId: params.mappingVersionId ?? null,
      sourceRecordRef: params.sourceRecordRef,
      payloadSha256,
      bronzeStorageKey: params.bronzeStorageKey,
      isSynthetic: params.isSynthetic,
    });
    return {
      canonicalEntityId: outcome.record.id,
      outOfOrderIgnored: outcome.outOfOrderIgnored,
      isReopening: outcome.isReopening,
    };
  }
}
