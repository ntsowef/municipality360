import {
  buildGeographicServiceIntelligence,
  computeServicePerformanceRollups,
  detectRepeatFailures,
  resolveServiceCategory,
  SERVICE_CONTROL_TOWER_METHODOLOGY,
  validateResolutionVerification,
  type GeographicServiceIntelligenceReport,
  type PerformanceScopeTypeCode,
  type ServiceCategoryRecord,
  type ServiceIndicatorMethodologyEntry,
  type ServiceRequestIntelligenceInput,
  type ServiceResolutionPerfInput,
  type ServiceWorkOrderInput,
  type SyntheticServiceSprint6Dataset,
} from '@m360/service-engine';

import {
  Prisma,
  type CanonicalServiceRequest,
  type CanonicalWorkOrder,
  type CitizenFeedback,
  type CompletionEvidence,
  type Document,
  type RepeatFailure,
  type ServicePerformance,
  type ServiceResolution,
} from '../generated/tenant-prisma/client.js';
import {
  CitizenFeedbackChannel,
  CompletionEvidenceType,
  EscalationStatus,
  EvidenceReviewStatus,
  RepeatFailureStatus,
  ResolutionVerificationStatus,
  ServiceDomain,
  SlaCategory,
  SlaClockStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export class ServiceVerificationSodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceVerificationSodError';
  }
}

export class ServiceEvidenceRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceEvidenceRequiredError';
  }
}

export class ServiceResolutionConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceResolutionConcurrencyError';
  }
}

export class ServiceControlTowerEntityNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceControlTowerEntityNotFoundError';
  }
}

export type CompletionEvidenceWithDoc = CompletionEvidence & {
  document: Pick<Document, 'id' | 'filename' | 'contentType' | 'byteSize' | 'sha256'> | null;
};

export type ServiceResolutionWithRelations = ServiceResolution & {
  serviceRequest: Pick<
    CanonicalServiceRequest,
    'id' | 'externalReference' | 'serviceCategory' | 'serviceSubcategory' | 'ward' | 'region' | 'department'
  >;
  workOrder: Pick<CanonicalWorkOrder, 'id' | 'externalWorkOrderRef' | 'normalisedStatus'> | null;
  evidence: CompletionEvidenceWithDoc[];
};

export type CitizenFeedbackWithRelations = CitizenFeedback & {
  serviceRequest: Pick<
    CanonicalServiceRequest,
    'id' | 'externalReference' | 'serviceCategory' | 'ward' | 'region'
  >;
  serviceResolution: Pick<ServiceResolution, 'id' | 'resolutionRef' | 'verificationStatus'> | null;
};

export interface RecordServiceResolutionRepoInput {
  resolutionRef: string;
  serviceRequestId: string;
  workOrderId?: string | null;
  reportedResolutionAt: Date;
  reportedBy: string;
  reportedSummary: string;
  contractorRef?: string | null;
  contractorName?: string | null;
  isSynthetic?: boolean;
}

export interface AttachCompletionEvidenceRepoInput {
  serviceResolutionId: string;
  workOrderId?: string | null;
  documentId?: string | null;
  evidenceType: CompletionEvidenceType;
  title: string;
  description?: string | null;
  externalReference?: string | null;
  evidenceSha256?: string | null;
  capturedAt: Date;
  capturedBy: string;
  latitude?: number | null;
  longitude?: number | null;
  isSynthetic?: boolean;
}

export interface VerifyServiceResolutionRepoInput {
  resolutionId: string;
  expectedVersion: number;
  targetStatus: 'verified' | 'rejected_insufficient_evidence' | 'reopened_after_verification';
  verifiedBy: string;
  verificationNote: string;
}

export interface RecordCitizenFeedbackRepoInput {
  feedbackRef: string;
  serviceRequestId: string;
  serviceResolutionId?: string | null;
  channel: CitizenFeedbackChannel;
  rating: number;
  resolutionConfirmedByCitizen?: boolean | null;
  commentRedacted?: string | null;
  ward?: string | null;
  region?: string | null;
  submittedAt: Date;
  isSynthetic?: boolean;
}

export interface ServiceControlTowerSnapshot {
  periodCode: string;
  asOf: string;
  totalRequests: number;
  openBacklogCount: number;
  resolvedCount: number;
  reportedResolvedCount: number;
  verifiedResolvedCount: number;
  pendingVerificationCount: number;
  rejectedVerificationCount: number;
  reopenedAfterVerificationCount: number;
  verificationRatePct: string | null;
  slaEvaluatedCount: number;
  slaMetCount: number;
  slaBreachedCount: number;
  slaCompliancePct: string | null;
  avgResolutionMinutes: string | null;
  reopenedCount: number;
  reopenRatePct: string | null;
  activeRepeatFailureCount: number;
  missingEvidenceCount: number;
  activeEscalationCount: number;
  citizenFeedbackCount: number;
  avgCitizenRating: string | null;
  citizenConfirmationRatePct: string | null;
  usesDemonstrationStandards: boolean;
  hasSyntheticData: boolean;
  wardPerformance: ServicePerformance[];
  regionalPerformance: ServicePerformance[];
  departmentalPerformance: ServicePerformance[];
  contractorPerformance: ServicePerformance[];
  categoryPerformance: ServicePerformance[];
  repeatFailures: RepeatFailure[];
  geographicIntelligence: GeographicServiceIntelligenceReport;
  methodology: readonly ServiceIndicatorMethodologyEntry[];
}

export interface SyntheticServiceSprint6ImportSummary {
  periodCode: string;
  resolutionsImported: number;
  evidenceImported: number;
  feedbackImported: number;
  repeatFailuresDetected: number;
  performanceScopesPersisted: number;
  asOf: string;
}

/**
 * Tenant-scoped repository for Phase 4B Sprint 6:
 * Service Resolution Verification (SoD + Completion Evidence), Repeat Infrastructure Failure
 * Clustering, Multi-Dimensional Service Performance, Zero-PII Citizen Feedback, Small-Count
 * Suppressed GIS Intelligence, and the Executive Service Delivery Control Tower.
 *
 * Strictly `TenantTx`-only with sequential awaits and forced PostgreSQL RLS.
 */
export class ServiceControlTowerRepository {
  async listResolutions(
    tx: TenantTx,
    options: {
      verificationStatus?: ResolutionVerificationStatus | null;
      contractorRef?: string | null;
      search?: string | null;
      limit?: number | null;
    } = {},
  ): Promise<ServiceResolutionWithRelations[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const search = options.search?.trim();

    return tx.db.serviceResolution.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.verificationStatus ? { verificationStatus: options.verificationStatus } : {}),
        ...(options.contractorRef
          ? { contractorRef: { equals: options.contractorRef.trim(), mode: 'insensitive' } }
          : {}),
        ...(search
          ? {
              OR: [
                { resolutionRef: { contains: search, mode: 'insensitive' } },
                { contractorRef: { contains: search, mode: 'insensitive' } },
                { contractorName: { contains: search, mode: 'insensitive' } },
                { reportedSummary: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        serviceRequest: {
          select: {
            id: true,
            externalReference: true,
            serviceCategory: true,
            serviceSubcategory: true,
            ward: true,
            region: true,
            department: true,
          },
        },
        workOrder: {
          select: { id: true, externalWorkOrderRef: true, normalisedStatus: true },
        },
        evidence: {
          include: {
            document: {
              select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
            },
          },
          orderBy: [{ capturedAt: 'desc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ reportedResolutionAt: 'desc' }, { resolutionRef: 'asc' }],
      take: limit,
    });
  }

  async recordResolution(
    tx: TenantTx,
    input: RecordServiceResolutionRepoInput,
  ): Promise<ServiceResolutionWithRelations> {
    const sr = await tx.db.canonicalServiceRequest.findFirst({
      where: { municipalityId: tx.tenantId, id: input.serviceRequestId },
      select: { id: true },
    });
    if (!sr) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Canonical service request '${input.serviceRequestId}' was not found in this tenant.`,
      );
    }

    if (input.workOrderId) {
      const wo = await tx.db.canonicalWorkOrder.findFirst({
        where: { municipalityId: tx.tenantId, id: input.workOrderId },
        select: { id: true },
      });
      if (!wo) {
        throw new ServiceControlTowerEntityNotFoundError(
          `Canonical work order '${input.workOrderId}' was not found in this tenant.`,
        );
      }
    }

    return tx.db.serviceResolution.upsert({
      where: {
        municipalityId_resolutionRef: {
          municipalityId: tx.tenantId,
          resolutionRef: input.resolutionRef.trim(),
        },
      },
      create: {
        municipalityId: tx.tenantId,
        resolutionRef: input.resolutionRef.trim(),
        serviceRequestId: input.serviceRequestId,
        workOrderId: input.workOrderId ?? null,
        reportedResolutionAt: input.reportedResolutionAt,
        reportedBy: input.reportedBy.trim(),
        reportedSummary: input.reportedSummary.trim(),
        contractorRef: input.contractorRef?.trim() ?? null,
        contractorName: input.contractorName?.trim() ?? null,
        verificationStatus: ResolutionVerificationStatus.pending_verification,
        isVerifiedResolution: false,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        workOrderId: input.workOrderId ?? null,
        reportedResolutionAt: input.reportedResolutionAt,
        reportedSummary: input.reportedSummary.trim(),
        contractorRef: input.contractorRef?.trim() ?? null,
        contractorName: input.contractorName?.trim() ?? null,
      },
      include: {
        serviceRequest: {
          select: {
            id: true,
            externalReference: true,
            serviceCategory: true,
            serviceSubcategory: true,
            ward: true,
            region: true,
            department: true,
          },
        },
        workOrder: {
          select: { id: true, externalWorkOrderRef: true, normalisedStatus: true },
        },
        evidence: {
          include: {
            document: {
              select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
            },
          },
          orderBy: [{ capturedAt: 'desc' }, { id: 'asc' }],
        },
      },
    });
  }

  async attachCompletionEvidence(
    tx: TenantTx,
    input: AttachCompletionEvidenceRepoInput,
  ): Promise<CompletionEvidenceWithDoc> {
    const res = await tx.db.serviceResolution.findFirst({
      where: { municipalityId: tx.tenantId, id: input.serviceResolutionId },
      select: { id: true, workOrderId: true },
    });
    if (!res) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Service resolution '${input.serviceResolutionId}' was not found in this tenant.`,
      );
    }

    if (input.documentId) {
      const doc = await tx.db.document.findFirst({
        where: { municipalityId: tx.tenantId, id: input.documentId, deletedAt: null },
        select: { id: true },
      });
      if (!doc) {
        throw new ServiceControlTowerEntityNotFoundError(
          `Document '${input.documentId}' was not found in this tenant.`,
        );
      }
    }

    const workOrderId = input.workOrderId ?? res.workOrderId ?? null;
    if (workOrderId) {
      const wo = await tx.db.canonicalWorkOrder.findFirst({
        where: { municipalityId: tx.tenantId, id: workOrderId },
        select: { id: true },
      });
      if (!wo) {
        throw new ServiceControlTowerEntityNotFoundError(
          `Canonical work order '${workOrderId}' was not found in this tenant.`,
        );
      }
    }

    return tx.db.completionEvidence.create({
      data: {
        municipalityId: tx.tenantId,
        serviceResolutionId: res.id,
        workOrderId,
        documentId: input.documentId ?? null,
        evidenceType: input.evidenceType,
        title: input.title.trim(),
        description: input.description?.trim() ?? null,
        externalReference: input.externalReference?.trim() ?? null,
        evidenceSha256: input.evidenceSha256?.trim().toLowerCase() ?? null,
        capturedAt: input.capturedAt,
        capturedBy: input.capturedBy.trim(),
        latitude:
          input.latitude !== undefined && input.latitude !== null ? new Prisma.Decimal(input.latitude) : null,
        longitude:
          input.longitude !== undefined && input.longitude !== null
            ? new Prisma.Decimal(input.longitude)
            : null,
        reviewStatus: EvidenceReviewStatus.pending,
        isSynthetic: input.isSynthetic ?? false,
      },
      include: {
        document: {
          select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
        },
      },
    });
  }

  async reviewCompletionEvidence(
    tx: TenantTx,
    input: {
      evidenceId: string;
      reviewStatus: 'accepted' | 'rejected';
      reviewedBy: string;
      reviewNote: string;
    },
  ): Promise<CompletionEvidenceWithDoc> {
    const existing = await tx.db.completionEvidence.findFirst({
      where: { municipalityId: tx.tenantId, id: input.evidenceId },
      select: { id: true },
    });
    if (!existing) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Completion evidence '${input.evidenceId}' was not found in this tenant.`,
      );
    }

    return tx.db.completionEvidence.update({
      where: { id: existing.id },
      data: {
        reviewStatus: input.reviewStatus,
        reviewedBy: input.reviewedBy.trim(),
        reviewedAt: new Date(),
        reviewNote: input.reviewNote.trim(),
      },
      include: {
        document: {
          select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
        },
      },
    });
  }

  async verifyResolution(
    tx: TenantTx,
    input: VerifyServiceResolutionRepoInput,
  ): Promise<ServiceResolutionWithRelations> {
    const existing = await tx.db.serviceResolution.findFirst({
      where: { municipalityId: tx.tenantId, id: input.resolutionId },
      include: {
        serviceRequest: {
          select: {
            id: true,
            externalReference: true,
            serviceCategory: true,
            serviceSubcategory: true,
            ward: true,
            region: true,
            department: true,
          },
        },
        evidence: { select: { id: true, reviewStatus: true } },
      },
    });
    if (!existing) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Service resolution '${input.resolutionId}' was not found in this tenant.`,
      );
    }

    if (existing.version !== input.expectedVersion) {
      throw new ServiceResolutionConcurrencyError(
        `Optimistic concurrency conflict on ServiceResolution '${existing.resolutionRef}': expected version ${input.expectedVersion}, found ${existing.version}.`,
      );
    }

    const catRows = await tx.db.serviceCategory.findMany({
      where: { municipalityId: tx.tenantId },
    });
    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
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

    const resolvedCat = resolveServiceCategory(
      {
        serviceCategory: existing.serviceRequest.serviceCategory,
        serviceSubcategory: existing.serviceRequest.serviceSubcategory,
      },
      categories,
    );
    const requiresCompletionEvidence = resolvedCat?.requiresCompletionEvidence ?? true;
    const acceptedEvidenceCount = existing.evidence.filter(
      (e) => e.reviewStatus === EvidenceReviewStatus.accepted,
    ).length;

    const check = validateResolutionVerification({
      currentStatus: existing.verificationStatus,
      targetStatus: input.targetStatus,
      reportedBy: existing.reportedBy,
      verifierSubject: input.verifiedBy,
      requiresCompletionEvidence,
      acceptedEvidenceCount,
      verificationNote: input.verificationNote,
    });

    if (!check.ok) {
      if (check.reasonCode === 'SOD_VIOLATION') {
        throw new ServiceVerificationSodError(check.message);
      }
      if (check.reasonCode === 'MISSING_REQUIRED_EVIDENCE') {
        throw new ServiceEvidenceRequiredError(check.message);
      }
      throw new ServiceResolutionConcurrencyError(check.message);
    }

    const updatedCount = await tx.db.serviceResolution.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: existing.id,
        version: input.expectedVersion,
      },
      data: {
        verificationStatus: input.targetStatus,
        isVerifiedResolution: input.targetStatus === 'verified',
        verifiedBy: input.verifiedBy.trim(),
        verifiedAt: new Date(),
        verificationNote: input.verificationNote.trim(),
        version: { increment: 1 },
      },
    });
    if (updatedCount.count !== 1) {
      throw new ServiceResolutionConcurrencyError(
        `Concurrent modification detected while verifying resolution '${existing.resolutionRef}'.`,
      );
    }

    const refreshed = await tx.db.serviceResolution.findFirst({
      where: { municipalityId: tx.tenantId, id: existing.id },
      include: {
        serviceRequest: {
          select: {
            id: true,
            externalReference: true,
            serviceCategory: true,
            serviceSubcategory: true,
            ward: true,
            region: true,
            department: true,
          },
        },
        workOrder: {
          select: { id: true, externalWorkOrderRef: true, normalisedStatus: true },
        },
        evidence: {
          include: {
            document: {
              select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
            },
          },
          orderBy: [{ capturedAt: 'desc' }, { id: 'asc' }],
        },
      },
    });
    if (!refreshed) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Service resolution '${input.resolutionId}' disappeared after update.`,
      );
    }
    return refreshed;
  }

  async detectAndSyncRepeatFailures(tx: TenantTx): Promise<RepeatFailure[]> {
    const catRows = await tx.db.serviceCategory.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ code: 'asc' }],
    });
    const srRows = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ reportedAt: 'desc' }],
      take: 2000,
    });
    const woRows = await tx.db.canonicalWorkOrder.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ externalWorkOrderRef: 'asc' }],
      take: 4000,
    });

    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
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

    const requests: ServiceRequestIntelligenceInput[] = srRows.map((sr) => ({
      id: sr.id,
      externalReference: sr.externalReference,
      serviceCategory: sr.serviceCategory,
      serviceSubcategory: sr.serviceSubcategory,
      priority: sr.priority,
      normalisedStatus: sr.normalisedStatus,
      orgUnitId: sr.orgUnitId,
      department: sr.department,
      geoAreaId: sr.geoAreaId,
      ward: sr.ward,
      region: sr.region,
      assetReferenceId: sr.assetReferenceId,
      latitude: sr.latitude !== null ? Number(sr.latitude.toString()) : null,
      longitude: sr.longitude !== null ? Number(sr.longitude.toString()) : null,
      reportedAt: sr.reportedAt.toISOString(),
      sourceUpdatedAt: sr.sourceUpdatedAt ? sr.sourceUpdatedAt.toISOString() : null,
      resolvedAt: sr.resolvedAt ? sr.resolvedAt.toISOString() : null,
      lastSourceEventAt: sr.lastSourceEventAt.toISOString(),
      isSynthetic: sr.isSynthetic,
    }));

    const workOrders: ServiceWorkOrderInput[] = woRows.map((wo) => ({
      id: wo.id,
      externalWorkOrderRef: wo.externalWorkOrderRef,
      serviceRequestId: wo.serviceRequestId,
      relatedServiceRequestRefs: wo.relatedServiceRequestRefs,
      orgUnitId: wo.orgUnitId,
      responsibleDepartment: wo.responsibleDepartment,
      assignedTeamRef: wo.assignedTeamRef,
      workCategory: wo.workCategory,
      priority: wo.priority,
      normalisedStatus: wo.normalisedStatus,
      scheduledAt: wo.scheduledAt ? wo.scheduledAt.toISOString() : null,
      startedAt: wo.startedAt ? wo.startedAt.toISOString() : null,
      completedAt: wo.completedAt ? wo.completedAt.toISOString() : null,
      sourceUpdatedAt: wo.sourceUpdatedAt ? wo.sourceUpdatedAt.toISOString() : null,
      lastSourceEventAt: wo.lastSourceEventAt ? wo.lastSourceEventAt.toISOString() : null,
      completionEvidenceRefs: wo.completionEvidenceRefs,
      isSynthetic: wo.isSynthetic,
    }));

    const detected = detectRepeatFailures({ requests, workOrders, categories });
    const persisted: RepeatFailure[] = [];

    for (const item of detected) {
      const saved = await tx.db.repeatFailure.upsert({
        where: {
          municipalityId_clusterKey: {
            municipalityId: tx.tenantId,
            clusterKey: item.clusterKey,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          clusterKey: item.clusterKey,
          serviceCategoryId: item.serviceCategoryId,
          serviceCategoryCode: item.serviceCategoryCode,
          serviceDomain: item.serviceDomain,
          geoAreaId: item.geoAreaId,
          assetReferenceId: item.assetReferenceId,
          ward: item.ward,
          region: item.region,
          occurrenceCount: item.occurrenceCount,
          firstReportedAt: new Date(item.firstReportedAt),
          lastReportedAt: new Date(item.lastReportedAt),
          centroidLat: item.centroidLat !== null ? new Prisma.Decimal(item.centroidLat) : null,
          centroidLng: item.centroidLng !== null ? new Prisma.Decimal(item.centroidLng) : null,
          radiusMeters: item.radiusMeters,
          relatedRequestRefs: item.relatedRequestRefs,
          relatedWorkOrderRefs: item.relatedWorkOrderRefs,
          severity: item.severity,
          status: RepeatFailureStatus.open,
          summary: item.summary,
          indicatorOnly: true,
          isSynthetic: item.isSynthetic,
        },
        update: {
          serviceCategoryId: item.serviceCategoryId,
          geoAreaId: item.geoAreaId,
          assetReferenceId: item.assetReferenceId,
          ward: item.ward,
          region: item.region,
          occurrenceCount: item.occurrenceCount,
          firstReportedAt: new Date(item.firstReportedAt),
          lastReportedAt: new Date(item.lastReportedAt),
          centroidLat: item.centroidLat !== null ? new Prisma.Decimal(item.centroidLat) : null,
          centroidLng: item.centroidLng !== null ? new Prisma.Decimal(item.centroidLng) : null,
          radiusMeters: item.radiusMeters,
          relatedRequestRefs: item.relatedRequestRefs,
          relatedWorkOrderRefs: item.relatedWorkOrderRefs,
          severity: item.severity,
          summary: item.summary,
          isSynthetic: item.isSynthetic,
        },
      });
      persisted.push(saved);
    }

    return persisted;
  }

  async listRepeatFailures(
    tx: TenantTx,
    options: {
      status?: RepeatFailureStatus | null;
      ward?: string | null;
      serviceDomain?: ServiceDomain | null;
      limit?: number | null;
    } = {},
  ): Promise<RepeatFailure[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    return tx.db.repeatFailure.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.status ? { status: options.status } : {}),
        ...(options.ward ? { ward: { equals: options.ward.trim(), mode: 'insensitive' } } : {}),
        ...(options.serviceDomain ? { serviceDomain: options.serviceDomain } : {}),
      },
      orderBy: [{ occurrenceCount: 'desc' }, { lastReportedAt: 'desc' }],
      take: limit,
    });
  }

  async updateRepeatFailureStatus(
    tx: TenantTx,
    input: {
      repeatFailureId: string;
      expectedVersion: number;
      status: RepeatFailureStatus;
      reviewedBy: string;
      reviewNote: string;
    },
  ): Promise<RepeatFailure> {
    const existing = await tx.db.repeatFailure.findFirst({
      where: { municipalityId: tx.tenantId, id: input.repeatFailureId },
      select: { id: true, clusterKey: true, version: true },
    });
    if (!existing) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Repeat failure '${input.repeatFailureId}' was not found in this tenant.`,
      );
    }
    if (existing.version !== input.expectedVersion) {
      throw new ServiceResolutionConcurrencyError(
        `Optimistic concurrency conflict on RepeatFailure '${existing.clusterKey}': expected version ${input.expectedVersion}, found ${existing.version}.`,
      );
    }

    const updated = await tx.db.repeatFailure.updateMany({
      where: { municipalityId: tx.tenantId, id: existing.id, version: input.expectedVersion },
      data: {
        status: input.status,
        reviewedBy: input.reviewedBy.trim(),
        reviewedAt: new Date(),
        reviewNote: input.reviewNote.trim(),
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) {
      throw new ServiceResolutionConcurrencyError(
        `Concurrent update detected on RepeatFailure '${existing.clusterKey}'.`,
      );
    }

    const refreshed = await tx.db.repeatFailure.findFirst({
      where: { municipalityId: tx.tenantId, id: existing.id },
    });
    if (!refreshed) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Repeat failure '${input.repeatFailureId}' disappeared after update.`,
      );
    }
    return refreshed;
  }

  async computeAndPersistPerformanceRollups(
    tx: TenantTx,
    options: {
      periodCode?: string | null;
      asOfIso?: string | null;
      actorSubject: string;
    },
  ): Promise<ServicePerformance[]> {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const periodCode = options.periodCode?.trim() || asOfIso.slice(0, 7);

    const catRows = await tx.db.serviceCategory.findMany({ where: { municipalityId: tx.tenantId } });
    const stdRows = await tx.db.serviceStandard.findMany({
      where: { municipalityId: tx.tenantId, isActive: true },
      select: { isDemonstrationTarget: true },
    });
    const srRows = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ reportedAt: 'desc' }],
      take: 2000,
    });
    const resRows = await tx.db.serviceResolution.findMany({
      where: { municipalityId: tx.tenantId },
      include: {
        serviceRequest: { select: { serviceCategory: true, serviceSubcategory: true } },
        evidence: { select: { reviewStatus: true } },
      },
      take: 2000,
    });
    const clockRows = await tx.db.sLAClock.findMany({
      where: {
        municipalityId: tx.tenantId,
        slaCategory: SlaCategory.service_delivery,
        entityType: 'service_request',
      },
      select: { entityId: true, status: true, isDemonstrationTarget: true },
    });
    const repeatRows = await tx.db.repeatFailure.findMany({
      where: {
        municipalityId: tx.tenantId,
        status: {
          in: [
            RepeatFailureStatus.open,
            RepeatFailureStatus.under_review,
            RepeatFailureStatus.capital_intervention_recommended,
          ],
        },
      },
    });
    const feedbackRows = await tx.db.citizenFeedback.findMany({
      where: { municipalityId: tx.tenantId },
      select: {
        serviceRequestId: true,
        rating: true,
        resolutionConfirmedByCitizen: true,
        isSynthetic: true,
      },
      take: 5000,
    });

    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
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

    const requests: ServiceRequestIntelligenceInput[] = srRows.map((sr) => ({
      id: sr.id,
      externalReference: sr.externalReference,
      serviceCategory: sr.serviceCategory,
      serviceSubcategory: sr.serviceSubcategory,
      priority: sr.priority,
      normalisedStatus: sr.normalisedStatus,
      orgUnitId: sr.orgUnitId,
      department: sr.department,
      geoAreaId: sr.geoAreaId,
      ward: sr.ward,
      region: sr.region,
      assetReferenceId: sr.assetReferenceId,
      latitude: sr.latitude !== null ? Number(sr.latitude.toString()) : null,
      longitude: sr.longitude !== null ? Number(sr.longitude.toString()) : null,
      reportedAt: sr.reportedAt.toISOString(),
      sourceUpdatedAt: sr.sourceUpdatedAt ? sr.sourceUpdatedAt.toISOString() : null,
      resolvedAt: sr.resolvedAt ? sr.resolvedAt.toISOString() : null,
      lastSourceEventAt: sr.lastSourceEventAt.toISOString(),
      isSynthetic: sr.isSynthetic,
    }));

    const resolutions: ServiceResolutionPerfInput[] = resRows.map((r) => {
      const cat = resolveServiceCategory(
        {
          serviceCategory: r.serviceRequest.serviceCategory,
          serviceSubcategory: r.serviceRequest.serviceSubcategory,
        },
        categories,
      );
      return {
        id: r.id,
        serviceRequestId: r.serviceRequestId,
        verificationStatus: r.verificationStatus,
        contractorRef: r.contractorRef,
        contractorName: r.contractorName,
        acceptedEvidenceCount: r.evidence.filter((e) => e.reviewStatus === EvidenceReviewStatus.accepted)
          .length,
        requiresCompletionEvidence: cat?.requiresCompletionEvidence ?? true,
        isSynthetic: r.isSynthetic,
      };
    });

    const usesDemonstrationStandards = stdRows.length === 0 || stdRows.some((s) => s.isDemonstrationTarget);

    const computed = computeServicePerformanceRollups({
      periodCode,
      requests,
      categories,
      resolutions,
      slaClocks: clockRows,
      repeatFailures: repeatRows.map((rf) => ({
        ward: rf.ward,
        region: rf.region,
        serviceCategoryCode: rf.serviceCategoryCode,
        relatedRequestRefs: rf.relatedRequestRefs,
      })),
      feedback: feedbackRows,
      usesDemonstrationStandards,
    });

    const saved: ServicePerformance[] = [];
    const computedAt = new Date(asOfIso);

    for (const row of computed) {
      const upserted = await tx.db.servicePerformance.upsert({
        where: {
          municipalityId_periodCode_scopeKey: {
            municipalityId: tx.tenantId,
            periodCode: row.periodCode,
            scopeKey: row.scopeKey,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          periodCode: row.periodCode,
          scopeType: row.scopeType,
          scopeKey: row.scopeKey,
          scopeLabel: row.scopeLabel,
          orgUnitId: row.orgUnitId,
          geoAreaId: row.geoAreaId,
          serviceCategoryId: row.serviceCategoryId,
          contractorRef: row.contractorRef,
          totalRequests: row.totalRequests,
          openBacklogCount: row.openBacklogCount,
          resolvedCount: row.resolvedCount,
          reportedResolvedCount: row.reportedResolvedCount,
          verifiedResolvedCount: row.verifiedResolvedCount,
          verificationRatePct:
            row.verificationRatePct !== null ? new Prisma.Decimal(row.verificationRatePct) : null,
          slaEvaluatedCount: row.slaEvaluatedCount,
          slaMetCount: row.slaMetCount,
          slaCompliancePct: row.slaCompliancePct !== null ? new Prisma.Decimal(row.slaCompliancePct) : null,
          avgResolutionMinutes:
            row.avgResolutionMinutes !== null ? new Prisma.Decimal(row.avgResolutionMinutes) : null,
          reopenedCount: row.reopenedCount,
          reopenRatePct: row.reopenRatePct !== null ? new Prisma.Decimal(row.reopenRatePct) : null,
          repeatFailureCount: row.repeatFailureCount,
          missingEvidenceCount: row.missingEvidenceCount,
          avgCitizenRating: row.avgCitizenRating !== null ? new Prisma.Decimal(row.avgCitizenRating) : null,
          citizenFeedbackCount: row.citizenFeedbackCount,
          citizenConfirmationRatePct:
            row.citizenConfirmationRatePct !== null
              ? new Prisma.Decimal(row.citizenConfirmationRatePct)
              : null,
          isDemonstrationStandards: row.isDemonstrationStandards,
          isSynthetic: row.isSynthetic,
          computedBy: options.actorSubject,
          computedAt,
        },
        update: {
          scopeLabel: row.scopeLabel,
          orgUnitId: row.orgUnitId,
          geoAreaId: row.geoAreaId,
          serviceCategoryId: row.serviceCategoryId,
          contractorRef: row.contractorRef,
          totalRequests: row.totalRequests,
          openBacklogCount: row.openBacklogCount,
          resolvedCount: row.resolvedCount,
          reportedResolvedCount: row.reportedResolvedCount,
          verifiedResolvedCount: row.verifiedResolvedCount,
          verificationRatePct:
            row.verificationRatePct !== null ? new Prisma.Decimal(row.verificationRatePct) : null,
          slaEvaluatedCount: row.slaEvaluatedCount,
          slaMetCount: row.slaMetCount,
          slaCompliancePct: row.slaCompliancePct !== null ? new Prisma.Decimal(row.slaCompliancePct) : null,
          avgResolutionMinutes:
            row.avgResolutionMinutes !== null ? new Prisma.Decimal(row.avgResolutionMinutes) : null,
          reopenedCount: row.reopenedCount,
          reopenRatePct: row.reopenRatePct !== null ? new Prisma.Decimal(row.reopenRatePct) : null,
          repeatFailureCount: row.repeatFailureCount,
          missingEvidenceCount: row.missingEvidenceCount,
          avgCitizenRating: row.avgCitizenRating !== null ? new Prisma.Decimal(row.avgCitizenRating) : null,
          citizenFeedbackCount: row.citizenFeedbackCount,
          citizenConfirmationRatePct:
            row.citizenConfirmationRatePct !== null
              ? new Prisma.Decimal(row.citizenConfirmationRatePct)
              : null,
          isDemonstrationStandards: row.isDemonstrationStandards,
          isSynthetic: row.isSynthetic,
          computedBy: options.actorSubject,
          computedAt,
        },
      });
      saved.push(upserted);
    }

    return saved;
  }

  async listPerformanceRollups(
    tx: TenantTx,
    options: {
      periodCode?: string | null;
      scopeType?: PerformanceScopeTypeCode | null;
      limit?: number | null;
    } = {},
  ): Promise<ServicePerformance[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    return tx.db.servicePerformance.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.periodCode ? { periodCode: options.periodCode.trim() } : {}),
        ...(options.scopeType ? { scopeType: options.scopeType } : {}),
      },
      orderBy: [{ periodCode: 'desc' }, { scopeType: 'asc' }, { totalRequests: 'desc' }, { scopeKey: 'asc' }],
      take: limit,
    });
  }

  async recordCitizenFeedback(
    tx: TenantTx,
    input: RecordCitizenFeedbackRepoInput,
  ): Promise<CitizenFeedbackWithRelations> {
    const sr = await tx.db.canonicalServiceRequest.findFirst({
      where: { municipalityId: tx.tenantId, id: input.serviceRequestId },
      select: { id: true, ward: true, region: true },
    });
    if (!sr) {
      throw new ServiceControlTowerEntityNotFoundError(
        `Canonical service request '${input.serviceRequestId}' was not found in this tenant.`,
      );
    }

    if (input.serviceResolutionId) {
      const res = await tx.db.serviceResolution.findFirst({
        where: { municipalityId: tx.tenantId, id: input.serviceResolutionId },
        select: { id: true },
      });
      if (!res) {
        throw new ServiceControlTowerEntityNotFoundError(
          `Service resolution '${input.serviceResolutionId}' was not found in this tenant.`,
        );
      }
    }

    return tx.db.citizenFeedback.upsert({
      where: {
        municipalityId_feedbackRef: {
          municipalityId: tx.tenantId,
          feedbackRef: input.feedbackRef.trim(),
        },
      },
      create: {
        municipalityId: tx.tenantId,
        feedbackRef: input.feedbackRef.trim(),
        serviceRequestId: sr.id,
        serviceResolutionId: input.serviceResolutionId ?? null,
        channel: input.channel,
        rating: input.rating,
        resolutionConfirmedByCitizen: input.resolutionConfirmedByCitizen ?? null,
        commentRedacted: input.commentRedacted?.trim() ?? null,
        ward: input.ward?.trim() ?? sr.ward ?? null,
        region: input.region?.trim() ?? sr.region ?? null,
        submittedAt: input.submittedAt,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        serviceResolutionId: input.serviceResolutionId ?? null,
        rating: input.rating,
        resolutionConfirmedByCitizen: input.resolutionConfirmedByCitizen ?? null,
        commentRedacted: input.commentRedacted?.trim() ?? null,
      },
      include: {
        serviceRequest: {
          select: { id: true, externalReference: true, serviceCategory: true, ward: true, region: true },
        },
        serviceResolution: {
          select: { id: true, resolutionRef: true, verificationStatus: true },
        },
      },
    });
  }

  async listCitizenFeedback(
    tx: TenantTx,
    options: {
      ward?: string | null;
      channel?: CitizenFeedbackChannel | null;
      limit?: number | null;
    } = {},
  ): Promise<CitizenFeedbackWithRelations[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    return tx.db.citizenFeedback.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.ward ? { ward: { equals: options.ward.trim(), mode: 'insensitive' } } : {}),
        ...(options.channel ? { channel: options.channel } : {}),
      },
      include: {
        serviceRequest: {
          select: { id: true, externalReference: true, serviceCategory: true, ward: true, region: true },
        },
        serviceResolution: {
          select: { id: true, resolutionRef: true, verificationStatus: true },
        },
      },
      orderBy: [{ submittedAt: 'desc' }, { feedbackRef: 'asc' }],
      take: limit,
    });
  }

  async getGeographicIntelligence(
    tx: TenantTx,
    options: { applySmallCountSuppression: boolean },
  ): Promise<GeographicServiceIntelligenceReport> {
    const srRows = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ reportedAt: 'desc' }],
      take: 2000,
    });
    const resRows = await tx.db.serviceResolution.findMany({
      where: { municipalityId: tx.tenantId },
      select: {
        id: true,
        serviceRequestId: true,
        verificationStatus: true,
        contractorRef: true,
        contractorName: true,
        isSynthetic: true,
      },
    });
    const clockRows = await tx.db.sLAClock.findMany({
      where: {
        municipalityId: tx.tenantId,
        slaCategory: SlaCategory.service_delivery,
        entityType: 'service_request',
      },
      select: { entityId: true, status: true, isDemonstrationTarget: true },
    });
    const repeatRows = await tx.db.repeatFailure.findMany({
      where: {
        municipalityId: tx.tenantId,
        status: {
          in: [
            RepeatFailureStatus.open,
            RepeatFailureStatus.under_review,
            RepeatFailureStatus.capital_intervention_recommended,
          ],
        },
      },
      select: { ward: true },
    });

    const requests: ServiceRequestIntelligenceInput[] = srRows.map((sr) => ({
      id: sr.id,
      externalReference: sr.externalReference,
      serviceCategory: sr.serviceCategory,
      serviceSubcategory: sr.serviceSubcategory,
      priority: sr.priority,
      normalisedStatus: sr.normalisedStatus,
      orgUnitId: sr.orgUnitId,
      department: sr.department,
      geoAreaId: sr.geoAreaId,
      ward: sr.ward,
      region: sr.region,
      assetReferenceId: sr.assetReferenceId,
      latitude: sr.latitude !== null ? Number(sr.latitude.toString()) : null,
      longitude: sr.longitude !== null ? Number(sr.longitude.toString()) : null,
      reportedAt: sr.reportedAt.toISOString(),
      sourceUpdatedAt: sr.sourceUpdatedAt ? sr.sourceUpdatedAt.toISOString() : null,
      resolvedAt: sr.resolvedAt ? sr.resolvedAt.toISOString() : null,
      lastSourceEventAt: sr.lastSourceEventAt.toISOString(),
      isSynthetic: sr.isSynthetic,
    }));

    const resolutions: ServiceResolutionPerfInput[] = resRows.map((r) => ({
      ...r,
      acceptedEvidenceCount: 0,
      requiresCompletionEvidence: true,
    }));

    return buildGeographicServiceIntelligence({
      requests,
      resolutions,
      slaClocks: clockRows,
      repeatFailures: repeatRows,
      applySmallCountSuppression: options.applySmallCountSuppression,
    });
  }

  async getServiceControlTower(
    tx: TenantTx,
    options: {
      periodCode?: string | null;
      applySmallCountSuppression?: boolean;
    } = {},
  ): Promise<ServiceControlTowerSnapshot> {
    const latestPerf = await tx.db.servicePerformance.findFirst({
      where: { municipalityId: tx.tenantId, scopeKey: 'municipality:all' },
      orderBy: [{ periodCode: 'desc' }, { computedAt: 'desc' }],
    });
    const periodCode =
      options.periodCode?.trim() || latestPerf?.periodCode || new Date().toISOString().slice(0, 7);

    const perfRows = await tx.db.servicePerformance.findMany({
      where: { municipalityId: tx.tenantId, periodCode },
      orderBy: [{ totalRequests: 'desc' }, { scopeKey: 'asc' }],
    });

    const muni = perfRows.find((p) => p.scopeKey === 'municipality:all') ?? null;

    const resStatusCounts = await tx.db.serviceResolution.groupBy({
      by: ['verificationStatus'],
      where: { municipalityId: tx.tenantId },
      _count: { _all: true },
    });
    const resCountFor = (status: ResolutionVerificationStatus): number =>
      resStatusCounts.find((r) => r.verificationStatus === status)?._count._all ?? 0;

    const slaBreachedCount = await tx.db.sLAClock.count({
      where: {
        municipalityId: tx.tenantId,
        slaCategory: SlaCategory.service_delivery,
        status: SlaClockStatus.breached,
      },
    });
    const activeEscalationCount = await tx.db.escalation.count({
      where: {
        municipalityId: tx.tenantId,
        policy: { slaCategory: SlaCategory.service_delivery },
        status: { in: [EscalationStatus.triggered, EscalationStatus.suppressed_outage_flood] },
      },
    });

    const repeatFailures = await this.listRepeatFailures(tx, { limit: 100 });
    const activeRepeatFailureCount = repeatFailures.filter(
      (rf) =>
        rf.status === RepeatFailureStatus.open ||
        rf.status === RepeatFailureStatus.under_review ||
        rf.status === RepeatFailureStatus.capital_intervention_recommended,
    ).length;

    const geographicIntelligence = await this.getGeographicIntelligence(tx, {
      applySmallCountSuppression: options.applySmallCountSuppression ?? true,
    });

    const hasSyntheticData =
      (muni?.isSynthetic ?? false) ||
      repeatFailures.some((rf) => rf.isSynthetic) ||
      (await tx.db.canonicalServiceRequest.count({
        where: { municipalityId: tx.tenantId, isSynthetic: true },
      })) > 0;

    return {
      periodCode,
      asOf: (muni?.computedAt ?? new Date()).toISOString(),
      totalRequests: muni?.totalRequests ?? 0,
      openBacklogCount: muni?.openBacklogCount ?? 0,
      resolvedCount: muni?.resolvedCount ?? 0,
      reportedResolvedCount: muni?.reportedResolvedCount ?? 0,
      verifiedResolvedCount: muni?.verifiedResolvedCount ?? 0,
      pendingVerificationCount: resCountFor(ResolutionVerificationStatus.pending_verification),
      rejectedVerificationCount: resCountFor(ResolutionVerificationStatus.rejected_insufficient_evidence),
      reopenedAfterVerificationCount: resCountFor(ResolutionVerificationStatus.reopened_after_verification),
      verificationRatePct: muni?.verificationRatePct?.toFixed(2) ?? null,
      slaEvaluatedCount: muni?.slaEvaluatedCount ?? 0,
      slaMetCount: muni?.slaMetCount ?? 0,
      slaBreachedCount,
      slaCompliancePct: muni?.slaCompliancePct?.toFixed(2) ?? null,
      avgResolutionMinutes: muni?.avgResolutionMinutes?.toFixed(2) ?? null,
      reopenedCount: muni?.reopenedCount ?? 0,
      reopenRatePct: muni?.reopenRatePct?.toFixed(2) ?? null,
      activeRepeatFailureCount,
      missingEvidenceCount: muni?.missingEvidenceCount ?? 0,
      activeEscalationCount,
      citizenFeedbackCount: muni?.citizenFeedbackCount ?? 0,
      avgCitizenRating: muni?.avgCitizenRating?.toFixed(2) ?? null,
      citizenConfirmationRatePct: muni?.citizenConfirmationRatePct?.toFixed(2) ?? null,
      usesDemonstrationStandards: muni?.isDemonstrationStandards ?? true,
      hasSyntheticData,
      wardPerformance: perfRows.filter((p) => p.scopeType === 'ward'),
      regionalPerformance: perfRows.filter((p) => p.scopeType === 'region'),
      departmentalPerformance: perfRows.filter((p) => p.scopeType === 'department'),
      contractorPerformance: perfRows.filter((p) => p.scopeType === 'contractor'),
      categoryPerformance: perfRows.filter((p) => p.scopeType === 'service_category'),
      repeatFailures,
      geographicIntelligence,
      methodology: SERVICE_CONTROL_TOWER_METHODOLOGY,
    };
  }

  /**
   * Idempotently imports Sprint 6 synthetic resolutions, completion evidence, citizen feedback,
   * repeat-failure clusters, and 6-dimensional performance rollups. Re-running produces 0 duplicates.
   */
  async importSyntheticServiceSprint6(
    tx: TenantTx,
    dataset: SyntheticServiceSprint6Dataset,
    actorSubject = 'seed-service-s6',
  ): Promise<SyntheticServiceSprint6ImportSummary> {
    const srs = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: tx.tenantId },
      select: { id: true, externalReference: true, ward: true, region: true },
    });
    const srByRef = new Map(srs.map((s) => [s.externalReference.toUpperCase(), s]));

    const wos = await tx.db.canonicalWorkOrder.findMany({
      where: { municipalityId: tx.tenantId },
      select: { id: true, externalWorkOrderRef: true },
    });
    const woByRef = new Map(wos.map((w) => [w.externalWorkOrderRef.toUpperCase(), w.id]));

    let resolutionsImported = 0;
    let evidenceImported = 0;
    const resIdByRef = new Map<string, string>();

    for (const r of dataset.resolutions) {
      const sr = srByRef.get(r.serviceRequestExternalRef.toUpperCase());
      if (!sr) continue;
      const workOrderId = r.workOrderExternalRef
        ? (woByRef.get(r.workOrderExternalRef.toUpperCase()) ?? null)
        : null;

      const savedRes = await tx.db.serviceResolution.upsert({
        where: {
          municipalityId_resolutionRef: {
            municipalityId: tx.tenantId,
            resolutionRef: r.resolutionRef,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          resolutionRef: r.resolutionRef,
          serviceRequestId: sr.id,
          workOrderId,
          reportedResolutionAt: new Date(r.reportedResolutionAt),
          reportedBy: r.reportedBy,
          reportedSummary: r.reportedSummary,
          contractorRef: r.contractorRef,
          contractorName: r.contractorName,
          verificationStatus: r.verificationStatus,
          isVerifiedResolution: r.verificationStatus === 'verified',
          verifiedBy: r.verifiedBy,
          verifiedAt: r.verifiedAt ? new Date(r.verifiedAt) : null,
          verificationNote: r.verificationNote,
          isSynthetic: true,
        },
        update: {
          workOrderId,
          reportedResolutionAt: new Date(r.reportedResolutionAt),
          reportedSummary: r.reportedSummary,
          contractorRef: r.contractorRef,
          contractorName: r.contractorName,
          isSynthetic: true,
        },
      });
      resIdByRef.set(r.resolutionRef.toUpperCase(), savedRes.id);
      resolutionsImported += 1;

      for (const ev of r.evidence) {
        const existingEv = await tx.db.completionEvidence.findFirst({
          where: {
            municipalityId: tx.tenantId,
            serviceResolutionId: savedRes.id,
            externalReference: ev.externalReference,
          },
          select: { id: true },
        });
        if (!existingEv) {
          await tx.db.completionEvidence.create({
            data: {
              municipalityId: tx.tenantId,
              serviceResolutionId: savedRes.id,
              workOrderId,
              evidenceType: ev.evidenceType,
              title: ev.title,
              description: ev.description,
              externalReference: ev.externalReference,
              evidenceSha256: ev.evidenceSha256,
              capturedAt: new Date(ev.capturedAt),
              capturedBy: ev.capturedBy,
              reviewStatus: ev.reviewStatus,
              reviewedBy: ev.reviewedBy,
              reviewedAt: ev.reviewedAt ? new Date(ev.reviewedAt) : null,
              reviewNote: ev.reviewNote,
              isSynthetic: true,
            },
          });
        }
        evidenceImported += 1;
      }
    }

    let feedbackImported = 0;
    for (const fb of dataset.feedback) {
      const sr = srByRef.get(fb.serviceRequestExternalRef.toUpperCase());
      if (!sr) continue;
      const serviceResolutionId = fb.resolutionRef
        ? (resIdByRef.get(fb.resolutionRef.toUpperCase()) ?? null)
        : null;

      await tx.db.citizenFeedback.upsert({
        where: {
          municipalityId_feedbackRef: {
            municipalityId: tx.tenantId,
            feedbackRef: fb.feedbackRef,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          feedbackRef: fb.feedbackRef,
          serviceRequestId: sr.id,
          serviceResolutionId,
          channel: fb.channel,
          rating: fb.rating,
          resolutionConfirmedByCitizen: fb.resolutionConfirmedByCitizen,
          commentRedacted: fb.commentRedacted,
          ward: fb.ward || sr.ward || null,
          region: sr.region ?? null,
          submittedAt: new Date(fb.submittedAt),
          isSynthetic: true,
        },
        update: {
          serviceResolutionId,
          rating: fb.rating,
          resolutionConfirmedByCitizen: fb.resolutionConfirmedByCitizen,
          commentRedacted: fb.commentRedacted,
          isSynthetic: true,
        },
      });
      feedbackImported += 1;
    }

    const repeats = await this.detectAndSyncRepeatFailures(tx);
    const perfRows = await this.computeAndPersistPerformanceRollups(tx, {
      periodCode: dataset.periodCode,
      asOfIso: dataset.asOfIso,
      actorSubject,
    });

    return {
      periodCode: dataset.periodCode,
      resolutionsImported,
      evidenceImported,
      feedbackImported,
      repeatFailuresDetected: repeats.length,
      performanceScopesPersisted: perfRows.length,
      asOf: dataset.asOfIso,
    };
  }
}
