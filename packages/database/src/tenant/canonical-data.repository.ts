import { evaluateCanonicalUpdateOrder } from '@m360/canonical-models';

import type {
  CanonicalAssetReference,
  CanonicalServiceEvent,
  CanonicalServiceRequest,
  CanonicalWorkOrder,
  Prisma as TenantPrisma,
} from '../generated/tenant-prisma/client.js';
import {
  AssetOperationalStatus,
  CanonicalEntityType,
  CanonicalPriority,
  ServiceRequestStatus,
  WorkOrderStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export interface TenantLookupSnapshot {
  orgUnitsByKey: Record<string, string>;
  geoAreasByKey: Record<string, string>;
  serviceRequestIdsByRef: Record<string, string>;
  assetIdsByRef: Record<string, string>;
}

export interface UpsertServiceRequestInput {
  sourceSystemId: string;
  orgUnitId?: string | null;
  municipalEntity?: string | null;
  department?: string | null;
  externalReference: string;
  serviceCategory: string;
  serviceSubcategory?: string | null;
  description?: string | null;
  priority: CanonicalPriority;
  normalisedStatus: ServiceRequestStatus;
  originalSourceStatus?: string | null;
  reportedAt: Date;
  sourceUpdatedAt?: Date | null;
  resolvedAt?: Date | null;
  latitude?: number | null;
  longitude?: number | null;
  ward?: string | null;
  region?: string | null;
  geoAreaId?: string | null;
  assetReferenceId?: string | null;
  approvalRef?: string | null;
  explicitReversal?: boolean;
  lineageBatchId: string;
  schemaVersionId?: string | null;
  mappingVersionId?: string | null;
  sourceRecordRef: string;
  payloadSha256: string;
  bronzeStorageKey: string;
  ingestedAt?: Date;
  extAttributesJson?: TenantPrisma.InputJsonValue | null;
  isSynthetic?: boolean;
}

export interface UpsertWorkOrderInput {
  sourceSystemId: string;
  externalWorkOrderRef: string;
  serviceRequestId?: string | null;
  relatedServiceRequestRefs: string[];
  assetReferenceId?: string | null;
  orgUnitId?: string | null;
  responsibleDepartment?: string | null;
  assignedTeamRef?: string | null;
  workCategory: string;
  priority: CanonicalPriority;
  normalisedStatus: WorkOrderStatus;
  originalSourceStatus?: string | null;
  scheduledAt?: Date | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  sourceUpdatedAt?: Date | null;
  resolutionSummary?: string | null;
  completionEvidenceRefs: string[];
  approvalRef?: string | null;
  explicitReversal?: boolean;
  lineageBatchId: string;
  schemaVersionId?: string | null;
  mappingVersionId?: string | null;
  sourceRecordRef: string;
  payloadSha256: string;
  bronzeStorageKey: string;
  ingestedAt?: Date;
  extAttributesJson?: TenantPrisma.InputJsonValue | null;
  isSynthetic?: boolean;
}

export interface UpsertAssetReferenceInput {
  sourceSystemId: string;
  externalAssetRef: string;
  assetCategory: string;
  assetName: string;
  locationDescription?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  ward?: string | null;
  region?: string | null;
  geoAreaId?: string | null;
  orgUnitId?: string | null;
  responsibleDepartment?: string | null;
  operationalStatus: AssetOperationalStatus;
  sourceUpdatedAt?: Date | null;
  lineageBatchId: string;
  schemaVersionId?: string | null;
  mappingVersionId?: string | null;
  sourceRecordRef: string;
  payloadSha256: string;
  bronzeStorageKey: string;
  ingestedAt?: Date;
  extAttributesJson?: TenantPrisma.InputJsonValue | null;
  isSynthetic?: boolean;
}

export interface CanonicalUpsertOutcome<T> {
  record: T;
  created: boolean;
  updated: boolean;
  outOfOrderIgnored: boolean;
  isReopening: boolean;
  eventId: string;
}

/**
 * Tenant-scoped repository for Silver Canonical Models (`CanonicalServiceRequest`,
 * `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent`,
 * `ExternalReference`, `SourceRecordVersion`) enforcing out-of-order protection
 * and full Bronze-to-Silver lineage (Phase 3 §13). Strictly `TenantTx`-only.
 */
export class CanonicalDataRepository {
  async loadLookupSnapshot(tx: TenantTx): Promise<TenantLookupSnapshot> {
    const [orgUnits, geoAreas, srs, assets] = await Promise.all([
      tx.db.orgUnit.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true, name: true },
        take: 1_000,
      }),
      tx.db.geoArea.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true, name: true },
        take: 2_000,
      }),
      tx.db.canonicalServiceRequest.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, externalReference: true },
        take: 10_000,
      }),
      tx.db.canonicalAssetReference.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, externalAssetRef: true },
        take: 10_000,
      }),
    ]);

    const orgUnitsByKey: Record<string, string> = {};
    for (const u of orgUnits) {
      orgUnitsByKey[u.code] = u.id;
      orgUnitsByKey[u.code.toLowerCase()] = u.id;
      orgUnitsByKey[u.name.toLowerCase()] = u.id;
    }

    const geoAreasByKey: Record<string, string> = {};
    for (const g of geoAreas) {
      geoAreasByKey[g.code] = g.id;
      geoAreasByKey[g.code.toLowerCase()] = g.id;
      geoAreasByKey[g.name.toLowerCase()] = g.id;
    }

    const serviceRequestIdsByRef: Record<string, string> = {};
    for (const sr of srs) {
      serviceRequestIdsByRef[sr.externalReference] = sr.id;
    }

    const assetIdsByRef: Record<string, string> = {};
    for (const a of assets) {
      assetIdsByRef[a.externalAssetRef] = a.id;
    }

    return { orgUnitsByKey, geoAreasByKey, serviceRequestIdsByRef, assetIdsByRef };
  }

  async upsertServiceRequestWithLineage(
    tx: TenantTx,
    input: UpsertServiceRequestInput,
  ): Promise<CanonicalUpsertOutcome<CanonicalServiceRequest>> {
    const now = new Date();
    const incomingEventAt = input.sourceUpdatedAt ?? input.reportedAt;
    const existing = await tx.db.canonicalServiceRequest.findUnique({
      where: {
        municipalityId_sourceSystemId_externalReference: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          externalReference: input.externalReference,
        },
      },
    });

    const decision = evaluateCanonicalUpdateOrder(
      existing
        ? {
            normalisedStatus: existing.normalisedStatus,
            lastSourceEventAt: existing.lastSourceEventAt,
            recordVersion: existing.recordVersion,
          }
        : null,
      {
        normalisedStatus: input.normalisedStatus,
        incomingEventAt,
        approvalRef: input.approvalRef ?? null,
        explicitReversal: input.explicitReversal ?? false,
      },
    );

    let record: CanonicalServiceRequest;
    let created = false;
    let updated = false;

    if (!existing) {
      record = await tx.db.canonicalServiceRequest.create({
        data: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          orgUnitId: input.orgUnitId ?? null,
          municipalEntity: input.municipalEntity ?? null,
          department: input.department ?? null,
          externalReference: input.externalReference,
          serviceCategory: input.serviceCategory,
          serviceSubcategory: input.serviceSubcategory ?? null,
          description: input.description ?? null,
          priority: input.priority,
          normalisedStatus: input.normalisedStatus,
          originalSourceStatus: input.originalSourceStatus ?? null,
          reportedAt: input.reportedAt,
          sourceUpdatedAt: input.sourceUpdatedAt ?? null,
          resolvedAt: input.resolvedAt ?? null,
          lastSourceEventAt: incomingEventAt,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          ward: input.ward ?? null,
          region: input.region ?? null,
          geoAreaId: input.geoAreaId ?? null,
          assetReferenceId: input.assetReferenceId ?? null,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? null,
          mappingVersionId: input.mappingVersionId ?? null,
          sourceRecordRef: input.sourceRecordRef,
          recordVersion: 1,
          ...(input.extAttributesJson ? { extAttributesJson: input.extAttributesJson } : {}),
          isSynthetic: input.isSynthetic ?? false,
        },
      });
      created = true;
    } else if (decision.applyCanonicalUpdate) {
      record = await tx.db.canonicalServiceRequest.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          orgUnitId: input.orgUnitId ?? existing.orgUnitId,
          municipalEntity: input.municipalEntity ?? existing.municipalEntity,
          department: input.department ?? existing.department,
          serviceCategory: input.serviceCategory,
          serviceSubcategory: input.serviceSubcategory ?? existing.serviceSubcategory,
          description: input.description ?? existing.description,
          priority: input.priority,
          normalisedStatus: input.normalisedStatus,
          originalSourceStatus: input.originalSourceStatus ?? existing.originalSourceStatus,
          sourceUpdatedAt: input.sourceUpdatedAt ?? existing.sourceUpdatedAt,
          resolvedAt: decision.isReopening ? null : (input.resolvedAt ?? existing.resolvedAt),
          lastSourceEventAt: incomingEventAt,
          latitude: input.latitude ?? existing.latitude,
          longitude: input.longitude ?? existing.longitude,
          ward: input.ward ?? existing.ward,
          region: input.region ?? existing.region,
          geoAreaId: input.geoAreaId ?? existing.geoAreaId,
          assetReferenceId: input.assetReferenceId ?? existing.assetReferenceId,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? existing.schemaVersionId,
          mappingVersionId: input.mappingVersionId ?? existing.mappingVersionId,
          recordVersion: { increment: 1 },
        },
      });
      updated = true;
    } else {
      record = existing;
    }

    const event = await tx.db.canonicalServiceEvent.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        canonicalEntityType: CanonicalEntityType.service_request,
        canonicalEntityId: record.id,
        eventType: decision.eventType,
        previousStatus: existing?.normalisedStatus ?? null,
        newStatus: input.normalisedStatus,
        sourceEventAt: incomingEventAt,
        sourceRecordedAt: input.sourceUpdatedAt ?? input.reportedAt,
        ingestedAt: input.ingestedAt ?? now,
        sourceReference: input.sourceRecordRef,
        eventVersion: record.recordVersion,
        isReopening: decision.isReopening,
        isStatusReversal: decision.isStatusReversal,
        approvalRef: input.approvalRef ?? null,
        outOfOrderIgnored: decision.outOfOrderIgnored,
        lineageBatchId: input.lineageBatchId,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    await this.recordExternalReferenceAndVersion(tx, {
      sourceSystemId: input.sourceSystemId,
      sourceEntityType: 'service_request',
      sourceRecordId: input.externalReference,
      canonicalEntityType: CanonicalEntityType.service_request,
      canonicalEntityId: record.id,
      lineageBatchId: input.lineageBatchId,
      schemaVersionId: input.schemaVersionId ?? null,
      payloadSha256: input.payloadSha256,
      bronzeStorageKey: input.bronzeStorageKey,
      sourceEventAt: incomingEventAt,
      outOfOrderIgnored: decision.outOfOrderIgnored,
      isSynthetic: input.isSynthetic ?? false,
    });

    return {
      record,
      created,
      updated,
      outOfOrderIgnored: decision.outOfOrderIgnored,
      isReopening: decision.isReopening,
      eventId: event.id,
    };
  }

  async upsertWorkOrderWithLineage(
    tx: TenantTx,
    input: UpsertWorkOrderInput,
  ): Promise<CanonicalUpsertOutcome<CanonicalWorkOrder>> {
    const now = new Date();
    const incomingEventAt =
      input.sourceUpdatedAt ?? input.completedAt ?? input.startedAt ?? input.scheduledAt ?? now;
    const existing = await tx.db.canonicalWorkOrder.findUnique({
      where: {
        municipalityId_sourceSystemId_externalWorkOrderRef: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          externalWorkOrderRef: input.externalWorkOrderRef,
        },
      },
    });

    const decision = evaluateCanonicalUpdateOrder(
      existing
        ? {
            normalisedStatus: existing.normalisedStatus,
            lastSourceEventAt: existing.lastSourceEventAt,
            recordVersion: existing.recordVersion,
          }
        : null,
      {
        normalisedStatus: input.normalisedStatus,
        incomingEventAt,
        approvalRef: input.approvalRef ?? null,
        explicitReversal: input.explicitReversal ?? false,
      },
    );

    let record: CanonicalWorkOrder;
    let created = false;
    let updated = false;

    if (!existing) {
      record = await tx.db.canonicalWorkOrder.create({
        data: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          externalWorkOrderRef: input.externalWorkOrderRef,
          serviceRequestId: input.serviceRequestId ?? null,
          relatedServiceRequestRefs: input.relatedServiceRequestRefs,
          assetReferenceId: input.assetReferenceId ?? null,
          orgUnitId: input.orgUnitId ?? null,
          responsibleDepartment: input.responsibleDepartment ?? null,
          assignedTeamRef: input.assignedTeamRef ?? null,
          workCategory: input.workCategory,
          priority: input.priority,
          normalisedStatus: input.normalisedStatus,
          originalSourceStatus: input.originalSourceStatus ?? null,
          scheduledAt: input.scheduledAt ?? null,
          startedAt: input.startedAt ?? null,
          completedAt: input.completedAt ?? null,
          sourceUpdatedAt: input.sourceUpdatedAt ?? null,
          lastSourceEventAt: incomingEventAt,
          resolutionSummary: input.resolutionSummary ?? null,
          completionEvidenceRefs: input.completionEvidenceRefs,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? null,
          mappingVersionId: input.mappingVersionId ?? null,
          sourceRecordRef: input.sourceRecordRef,
          recordVersion: 1,
          ...(input.extAttributesJson ? { extAttributesJson: input.extAttributesJson } : {}),
          isSynthetic: input.isSynthetic ?? false,
        },
      });
      created = true;
    } else if (decision.applyCanonicalUpdate) {
      record = await tx.db.canonicalWorkOrder.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          serviceRequestId: input.serviceRequestId ?? existing.serviceRequestId,
          relatedServiceRequestRefs:
            input.relatedServiceRequestRefs.length > 0
              ? input.relatedServiceRequestRefs
              : existing.relatedServiceRequestRefs,
          assetReferenceId: input.assetReferenceId ?? existing.assetReferenceId,
          orgUnitId: input.orgUnitId ?? existing.orgUnitId,
          responsibleDepartment: input.responsibleDepartment ?? existing.responsibleDepartment,
          assignedTeamRef: input.assignedTeamRef ?? existing.assignedTeamRef,
          workCategory: input.workCategory,
          priority: input.priority,
          normalisedStatus: input.normalisedStatus,
          originalSourceStatus: input.originalSourceStatus ?? existing.originalSourceStatus,
          scheduledAt: input.scheduledAt ?? existing.scheduledAt,
          startedAt: input.startedAt ?? existing.startedAt,
          completedAt: decision.isReopening ? null : (input.completedAt ?? existing.completedAt),
          sourceUpdatedAt: input.sourceUpdatedAt ?? existing.sourceUpdatedAt,
          lastSourceEventAt: incomingEventAt,
          resolutionSummary: input.resolutionSummary ?? existing.resolutionSummary,
          completionEvidenceRefs:
            input.completionEvidenceRefs.length > 0
              ? input.completionEvidenceRefs
              : existing.completionEvidenceRefs,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? existing.schemaVersionId,
          mappingVersionId: input.mappingVersionId ?? existing.mappingVersionId,
          recordVersion: { increment: 1 },
        },
      });
      updated = true;
    } else {
      record = existing;
    }

    const event = await tx.db.canonicalServiceEvent.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        canonicalEntityType: CanonicalEntityType.work_order,
        canonicalEntityId: record.id,
        eventType: decision.eventType,
        previousStatus: existing?.normalisedStatus ?? null,
        newStatus: input.normalisedStatus,
        sourceEventAt: incomingEventAt,
        sourceRecordedAt: input.sourceUpdatedAt ?? null,
        ingestedAt: input.ingestedAt ?? now,
        sourceReference: input.sourceRecordRef,
        eventVersion: record.recordVersion,
        isReopening: decision.isReopening,
        isStatusReversal: decision.isStatusReversal,
        approvalRef: input.approvalRef ?? null,
        outOfOrderIgnored: decision.outOfOrderIgnored,
        lineageBatchId: input.lineageBatchId,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    await this.recordExternalReferenceAndVersion(tx, {
      sourceSystemId: input.sourceSystemId,
      sourceEntityType: 'work_order',
      sourceRecordId: input.externalWorkOrderRef,
      canonicalEntityType: CanonicalEntityType.work_order,
      canonicalEntityId: record.id,
      lineageBatchId: input.lineageBatchId,
      schemaVersionId: input.schemaVersionId ?? null,
      payloadSha256: input.payloadSha256,
      bronzeStorageKey: input.bronzeStorageKey,
      sourceEventAt: incomingEventAt,
      outOfOrderIgnored: decision.outOfOrderIgnored,
      isSynthetic: input.isSynthetic ?? false,
    });

    return {
      record,
      created,
      updated,
      outOfOrderIgnored: decision.outOfOrderIgnored,
      isReopening: decision.isReopening,
      eventId: event.id,
    };
  }

  async upsertAssetReferenceWithLineage(
    tx: TenantTx,
    input: UpsertAssetReferenceInput,
  ): Promise<CanonicalUpsertOutcome<CanonicalAssetReference>> {
    const now = new Date();
    const incomingEventAt = input.sourceUpdatedAt ?? now;
    const existing = await tx.db.canonicalAssetReference.findUnique({
      where: {
        municipalityId_sourceSystemId_externalAssetRef: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          externalAssetRef: input.externalAssetRef,
        },
      },
    });

    const isStale =
      existing?.lastSourceEventAt &&
      input.sourceUpdatedAt &&
      input.sourceUpdatedAt.getTime() < existing.lastSourceEventAt.getTime();

    let record: CanonicalAssetReference;
    let created = false;
    let updated = false;

    if (!existing) {
      record = await tx.db.canonicalAssetReference.create({
        data: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          externalAssetRef: input.externalAssetRef,
          assetCategory: input.assetCategory,
          assetName: input.assetName,
          locationDescription: input.locationDescription ?? null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          ward: input.ward ?? null,
          region: input.region ?? null,
          geoAreaId: input.geoAreaId ?? null,
          orgUnitId: input.orgUnitId ?? null,
          responsibleDepartment: input.responsibleDepartment ?? null,
          operationalStatus: input.operationalStatus,
          sourceUpdatedAt: input.sourceUpdatedAt ?? null,
          lastSourceEventAt: incomingEventAt,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? null,
          mappingVersionId: input.mappingVersionId ?? null,
          sourceRecordRef: input.sourceRecordRef,
          recordVersion: 1,
          ...(input.extAttributesJson ? { extAttributesJson: input.extAttributesJson } : {}),
          isSynthetic: input.isSynthetic ?? false,
        },
      });
      created = true;
    } else if (!isStale) {
      record = await tx.db.canonicalAssetReference.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          assetCategory: input.assetCategory,
          assetName: input.assetName,
          locationDescription: input.locationDescription ?? existing.locationDescription,
          latitude: input.latitude ?? existing.latitude,
          longitude: input.longitude ?? existing.longitude,
          ward: input.ward ?? existing.ward,
          region: input.region ?? existing.region,
          geoAreaId: input.geoAreaId ?? existing.geoAreaId,
          orgUnitId: input.orgUnitId ?? existing.orgUnitId,
          responsibleDepartment: input.responsibleDepartment ?? existing.responsibleDepartment,
          operationalStatus: input.operationalStatus,
          sourceUpdatedAt: input.sourceUpdatedAt ?? existing.sourceUpdatedAt,
          lastSourceEventAt: incomingEventAt,
          lineageBatchId: input.lineageBatchId,
          schemaVersionId: input.schemaVersionId ?? existing.schemaVersionId,
          mappingVersionId: input.mappingVersionId ?? existing.mappingVersionId,
          recordVersion: { increment: 1 },
        },
      });
      updated = true;
    } else {
      record = existing;
    }

    const event = await tx.db.canonicalServiceEvent.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        canonicalEntityType: CanonicalEntityType.asset_reference,
        canonicalEntityId: record.id,
        eventType: isStale ? 'event.out_of_order_ignored' : created ? 'record.created' : 'record.updated',
        previousStatus: existing?.operationalStatus ?? null,
        newStatus: input.operationalStatus,
        sourceEventAt: incomingEventAt,
        ingestedAt: input.ingestedAt ?? now,
        sourceReference: input.sourceRecordRef,
        eventVersion: record.recordVersion,
        outOfOrderIgnored: Boolean(isStale),
        lineageBatchId: input.lineageBatchId,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    await this.recordExternalReferenceAndVersion(tx, {
      sourceSystemId: input.sourceSystemId,
      sourceEntityType: 'asset_reference',
      sourceRecordId: input.externalAssetRef,
      canonicalEntityType: CanonicalEntityType.asset_reference,
      canonicalEntityId: record.id,
      lineageBatchId: input.lineageBatchId,
      schemaVersionId: input.schemaVersionId ?? null,
      payloadSha256: input.payloadSha256,
      bronzeStorageKey: input.bronzeStorageKey,
      sourceEventAt: incomingEventAt,
      outOfOrderIgnored: Boolean(isStale),
      isSynthetic: input.isSynthetic ?? false,
    });

    return {
      record,
      created,
      updated,
      outOfOrderIgnored: Boolean(isStale),
      isReopening: false,
      eventId: event.id,
    };
  }

  async listServiceRequests(
    tx: TenantTx,
    opts: {
      sourceSystemId?: string;
      status?: ServiceRequestStatus;
      serviceCategory?: string;
      priority?: CanonicalPriority;
      search?: string;
      limit: number;
      afterId?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<CanonicalServiceRequest[]> {
    const q = opts.search?.trim();
    return tx.db.canonicalServiceRequest.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.sourceSystemId ? { sourceSystemId: opts.sourceSystemId } : {}),
        ...(opts.status ? { normalisedStatus: opts.status } : {}),
        ...(opts.serviceCategory ? { serviceCategory: opts.serviceCategory } : {}),
        ...(opts.priority ? { priority: opts.priority } : {}),
        ...(q
          ? {
              OR: [
                { externalReference: { contains: q, mode: 'insensitive' } },
                { serviceCategory: { contains: q, mode: 'insensitive' } },
                { department: { contains: q, mode: 'insensitive' } },
                { ward: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
        ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
      },
      orderBy: [{ reportedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
  }

  async listWorkOrders(
    tx: TenantTx,
    opts: {
      sourceSystemId?: string;
      status?: WorkOrderStatus;
      serviceRequestId?: string;
      search?: string;
      limit: number;
      afterId?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<CanonicalWorkOrder[]> {
    const q = opts.search?.trim();
    return tx.db.canonicalWorkOrder.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.sourceSystemId ? { sourceSystemId: opts.sourceSystemId } : {}),
        ...(opts.status ? { normalisedStatus: opts.status } : {}),
        ...(opts.serviceRequestId ? { serviceRequestId: opts.serviceRequestId } : {}),
        ...(q
          ? {
              OR: [
                { externalWorkOrderRef: { contains: q, mode: 'insensitive' } },
                { workCategory: { contains: q, mode: 'insensitive' } },
                { responsibleDepartment: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
        ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
  }

  async listAssetReferences(
    tx: TenantTx,
    opts: {
      sourceSystemId?: string;
      assetCategory?: string;
      operationalStatus?: AssetOperationalStatus;
      search?: string;
      limit: number;
      afterId?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<CanonicalAssetReference[]> {
    const q = opts.search?.trim();
    return tx.db.canonicalAssetReference.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.sourceSystemId ? { sourceSystemId: opts.sourceSystemId } : {}),
        ...(opts.assetCategory ? { assetCategory: opts.assetCategory } : {}),
        ...(opts.operationalStatus ? { operationalStatus: opts.operationalStatus } : {}),
        ...(q
          ? {
              OR: [
                { externalAssetRef: { contains: q, mode: 'insensitive' } },
                { assetName: { contains: q, mode: 'insensitive' } },
                { assetCategory: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
        ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
      },
      orderBy: [{ externalAssetRef: 'asc' }, { id: 'asc' }],
      take: opts.limit + 1,
    });
  }

  async listServiceEvents(
    tx: TenantTx,
    opts: {
      canonicalEntityType?: CanonicalEntityType;
      canonicalEntityId?: string;
      outOfOrderOnly?: boolean;
      limit: number;
      afterId?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<CanonicalServiceEvent[]> {
    return tx.db.canonicalServiceEvent.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.canonicalEntityType ? { canonicalEntityType: opts.canonicalEntityType } : {}),
        ...(opts.canonicalEntityId ? { canonicalEntityId: opts.canonicalEntityId } : {}),
        ...(opts.outOfOrderOnly ? { outOfOrderIgnored: true } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
        ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
      },
      orderBy: [{ processedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
  }

  private async recordExternalReferenceAndVersion(
    tx: TenantTx,
    input: {
      sourceSystemId: string;
      sourceEntityType: string;
      sourceRecordId: string;
      canonicalEntityType: CanonicalEntityType;
      canonicalEntityId: string;
      lineageBatchId: string;
      schemaVersionId: string | null;
      payloadSha256: string;
      bronzeStorageKey: string;
      sourceEventAt: Date;
      outOfOrderIgnored: boolean;
      isSynthetic: boolean;
    },
  ): Promise<void> {
    const extRef = await tx.db.externalReference.upsert({
      where: {
        municipalityId_sourceSystemId_sourceEntityType_sourceRecordId: {
          municipalityId: tx.tenantId,
          sourceSystemId: input.sourceSystemId,
          sourceEntityType: input.sourceEntityType,
          sourceRecordId: input.sourceRecordId,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        sourceEntityType: input.sourceEntityType,
        sourceRecordId: input.sourceRecordId,
        canonicalEntityType: input.canonicalEntityType,
        canonicalEntityId: input.canonicalEntityId,
        firstSeenBatchId: input.lineageBatchId,
        lastSeenBatchId: input.lineageBatchId,
        lastPayloadSha256: input.payloadSha256,
        isSynthetic: input.isSynthetic,
      },
      update: input.outOfOrderIgnored
        ? {}
        : {
            lastSeenBatchId: input.lineageBatchId,
            lastPayloadSha256: input.payloadSha256,
          },
    });

    const latestVersion = await tx.db.sourceRecordVersion.findFirst({
      where: { municipalityId: tx.tenantId, externalReferenceId: extRef.id },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersion = (latestVersion?.versionNumber ?? 0) + 1;

    if (!input.outOfOrderIgnored && latestVersion) {
      await tx.db.sourceRecordVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          externalReferenceId: extRef.id,
          isSuperseded: false,
        },
        data: {
          isSuperseded: true,
          supersededByVersion: nextVersion,
          supersededReason: 'newer_source_event',
        },
      });
    }

    await tx.db.sourceRecordVersion.create({
      data: {
        municipalityId: tx.tenantId,
        externalReferenceId: extRef.id,
        sourceSystemId: input.sourceSystemId,
        versionNumber: nextVersion,
        payloadSha256: input.payloadSha256,
        sourceEventAt: input.sourceEventAt,
        lineageBatchId: input.lineageBatchId,
        schemaVersionId: input.schemaVersionId,
        bronzeStorageKey: input.bronzeStorageKey,
        isSuperseded: input.outOfOrderIgnored,
        supersededReason: input.outOfOrderIgnored ? 'out_of_order_stale_event' : null,
        isSynthetic: input.isSynthetic,
      },
    });
  }
}
