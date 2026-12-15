import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  DocumentRepository,
  EvidenceReviewStatus,
  ExportJobRepository,
  IdempotencyRepository,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  ServiceControlTowerEntityNotFoundError,
  ServiceControlTowerRepository,
  ServiceEvidenceRequiredError,
  ServiceResolutionConcurrencyError,
  ServiceVerificationSodError,
  type CitizenFeedbackWithRelations,
  type CompletionEvidenceWithDoc,
  type ExportJob,
  type RepeatFailure,
  type ServicePerformance,
  type ServiceResolutionWithRelations,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import type { TenantObjectStorage } from '@m360/storage';
import { recordServiceOperation, recordServiceVerification } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AttachServiceCompletionEvidenceInput,
  CompletionEvidenceRecordType,
  ComputeServicePerformanceRollupsInput,
  RecordServiceCitizenFeedbackInput,
  RecordServiceResolutionInput,
  RequestServiceReportInput,
  ReviewServiceCompletionEvidenceInput,
  ServiceCitizenFeedbackArgs,
  ServiceCitizenFeedbackType,
  ServiceControlTowerArgs,
  ServiceControlTowerType,
  ServicePerformanceRollupsArgs,
  ServicePerformanceRowType,
  ServiceRepeatFailuresArgs,
  ServiceRepeatFailureType,
  ServiceReportJobType,
  ServiceReportsArgs,
  ServiceResolutionRecordType,
  ServiceResolutionsArgs,
  UpdateServiceRepeatFailureStatusInput,
  VerifyServiceResolutionInput,
} from './service-sprint6.types.js';

function mapEvidence(row: CompletionEvidenceWithDoc): CompletionEvidenceRecordType {
  return {
    id: row.id,
    serviceResolutionId: row.serviceResolutionId,
    workOrderId: row.workOrderId,
    documentId: row.documentId,
    documentFilename: row.document?.filename ?? null,
    evidenceType: row.evidenceType,
    title: row.title,
    description: row.description,
    externalReference: row.externalReference,
    evidenceSha256: row.evidenceSha256,
    capturedAt: row.capturedAt,
    capturedBy: row.capturedBy,
    latitude: row.latitude !== null ? Number(row.latitude.toString()) : null,
    longitude: row.longitude !== null ? Number(row.longitude.toString()) : null,
    reviewStatus: row.reviewStatus,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    isSynthetic: row.isSynthetic,
  };
}

function mapResolution(row: ServiceResolutionWithRelations): ServiceResolutionRecordType {
  const evidence = row.evidence.map(mapEvidence);
  const acceptedEvidenceCount = row.evidence.filter(
    (e) => e.reviewStatus === EvidenceReviewStatus.accepted,
  ).length;
  return {
    id: row.id,
    resolutionRef: row.resolutionRef,
    serviceRequestId: row.serviceRequestId,
    serviceRequestRef: row.serviceRequest.externalReference,
    serviceCategory: row.serviceRequest.serviceCategory,
    serviceSubcategory: row.serviceRequest.serviceSubcategory,
    ward: row.serviceRequest.ward,
    department: row.serviceRequest.department,
    workOrderId: row.workOrderId,
    workOrderRef: row.workOrder?.externalWorkOrderRef ?? null,
    reportedResolutionAt: row.reportedResolutionAt,
    reportedBy: row.reportedBy,
    reportedSummary: row.reportedSummary,
    contractorRef: row.contractorRef,
    contractorName: row.contractorName,
    verificationStatus: row.verificationStatus,
    isVerifiedResolution: row.isVerifiedResolution,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    verificationNote: row.verificationNote,
    acceptedEvidenceCount,
    totalEvidenceCount: evidence.length,
    version: row.version,
    isSynthetic: row.isSynthetic,
    evidence,
  };
}

function mapRepeatFailure(row: RepeatFailure): ServiceRepeatFailureType {
  return {
    id: row.id,
    clusterKey: row.clusterKey,
    serviceCategoryId: row.serviceCategoryId,
    serviceCategoryCode: row.serviceCategoryCode,
    serviceDomain: row.serviceDomain,
    geoAreaId: row.geoAreaId,
    assetReferenceId: row.assetReferenceId,
    ward: row.ward,
    region: row.region,
    occurrenceCount: row.occurrenceCount,
    firstReportedAt: row.firstReportedAt,
    lastReportedAt: row.lastReportedAt,
    centroidLat: row.centroidLat !== null ? Number(row.centroidLat.toString()) : null,
    centroidLng: row.centroidLng !== null ? Number(row.centroidLng.toString()) : null,
    radiusMeters: row.radiusMeters,
    relatedRequestRefs: row.relatedRequestRefs,
    relatedWorkOrderRefs: row.relatedWorkOrderRefs,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    indicatorOnly: row.indicatorOnly,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    version: row.version,
    isSynthetic: row.isSynthetic,
  };
}

function mapPerf(row: ServicePerformance): ServicePerformanceRowType {
  return {
    id: row.id,
    periodCode: row.periodCode,
    scopeType: row.scopeType,
    scopeKey: row.scopeKey,
    scopeLabel: row.scopeLabel,
    contractorRef: row.contractorRef,
    totalRequests: row.totalRequests,
    openBacklogCount: row.openBacklogCount,
    resolvedCount: row.resolvedCount,
    reportedResolvedCount: row.reportedResolvedCount,
    verifiedResolvedCount: row.verifiedResolvedCount,
    verificationRatePct: row.verificationRatePct?.toFixed(2) ?? null,
    slaEvaluatedCount: row.slaEvaluatedCount,
    slaMetCount: row.slaMetCount,
    slaCompliancePct: row.slaCompliancePct?.toFixed(2) ?? null,
    avgResolutionMinutes: row.avgResolutionMinutes?.toFixed(2) ?? null,
    reopenedCount: row.reopenedCount,
    reopenRatePct: row.reopenRatePct?.toFixed(2) ?? null,
    repeatFailureCount: row.repeatFailureCount,
    missingEvidenceCount: row.missingEvidenceCount,
    avgCitizenRating: row.avgCitizenRating?.toFixed(2) ?? null,
    citizenFeedbackCount: row.citizenFeedbackCount,
    citizenConfirmationRatePct: row.citizenConfirmationRatePct?.toFixed(2) ?? null,
    isDemonstrationStandards: row.isDemonstrationStandards,
    isSynthetic: row.isSynthetic,
    computedAt: row.computedAt,
  };
}

function mapFeedback(row: CitizenFeedbackWithRelations): ServiceCitizenFeedbackType {
  return {
    id: row.id,
    feedbackRef: row.feedbackRef,
    serviceRequestId: row.serviceRequestId,
    serviceRequestRef: row.serviceRequest.externalReference,
    serviceCategory: row.serviceRequest.serviceCategory,
    serviceResolutionId: row.serviceResolutionId,
    resolutionRef: row.serviceResolution?.resolutionRef ?? null,
    channel: row.channel,
    rating: row.rating,
    resolutionConfirmedByCitizen: row.resolutionConfirmedByCitizen,
    commentRedacted: row.commentRedacted,
    ward: row.ward,
    region: row.region,
    submittedAt: row.submittedAt,
    isSynthetic: row.isSynthetic,
  };
}

function mapReportJob(job: ExportJob): ServiceReportJobType {
  return {
    id: job.id,
    dataset: job.dataset,
    format: job.format,
    status: job.status,
    requestedBy: job.requestedBy,
    documentId: job.documentId,
    rowCount: job.rowCount,
    errorSummary: job.errorSummary,
    downloadPath: job.status === 'completed' ? `/api/v1/service/reports/${job.id}/download` : null,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

/**
 * Application service for Phase 4B Sprint 6: Service Resolution Verification (SoD + Evidence),
 * Repeat Failures, Multi-Dimensional Performance Rollups, Zero-PII Citizen Feedback,
 * Small-Count Suppressed GIS Intelligence, Service Delivery Control Tower, and Reports.
 */
@Injectable()
export class ServiceControlTowerService {
  private readonly repo = new ServiceControlTowerRepository();
  private readonly exportRepo = new ExportJobRepository();
  private readonly docRepo = new DocumentRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
  ) {}

  async getControlTower(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceControlTowerArgs,
  ): Promise<ServiceControlTowerType> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view the Service Control Tower.');
    }
    const start = Date.now();
    // Only operational managers/verifiers may disable small-count (<5) suppression (Phase 4 §16-17)
    const canDisableSuppression =
      ability.can('manage', 'ServiceStandard') || ability.can('verify', 'ServiceRequest');
    const applySuppression = args.applySmallCountSuppression || !canDisableSuppression;

    const ct = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.getServiceControlTower(tx, {
        periodCode: args.periodCode ?? null,
        applySmallCountSuppression: applySuppression,
      }),
    );

    recordServiceOperation({
      operation: 'get_control_tower',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });

    return {
      ...ct,
      wardPerformance: ct.wardPerformance.map(mapPerf),
      regionalPerformance: ct.regionalPerformance.map(mapPerf),
      departmentalPerformance: ct.departmentalPerformance.map(mapPerf),
      contractorPerformance: ct.contractorPerformance.map(mapPerf),
      categoryPerformance: ct.categoryPerformance.map(mapPerf),
      repeatFailures: ct.repeatFailures.map(mapRepeatFailure),
      methodology: [...ct.methodology],
    };
  }

  async listResolutions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceResolutionsArgs,
  ): Promise<ServiceResolutionRecordType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view service resolutions.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listResolutions(tx, {
        verificationStatus: args.verificationStatus ?? null,
        contractorRef: args.contractorRef ?? null,
        search: args.search ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({
      operation: 'list_resolutions',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapResolution);
  }

  async listRepeatFailures(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceRepeatFailuresArgs,
  ): Promise<ServiceRepeatFailureType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view repeat failures.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listRepeatFailures(tx, {
        status: args.status ?? null,
        ward: args.ward ?? null,
        serviceDomain: args.serviceDomain ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({
      operation: 'list_repeat_failures',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapRepeatFailure);
  }

  async listPerformanceRollups(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServicePerformanceRollupsArgs,
  ): Promise<ServicePerformanceRowType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view service performance.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listPerformanceRollups(tx, {
        periodCode: args.periodCode ?? null,
        scopeType: args.scopeType ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({
      operation: 'list_performance_rollups',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapPerf);
  }

  async listCitizenFeedback(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceCitizenFeedbackArgs,
  ): Promise<ServiceCitizenFeedbackType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view citizen feedback.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listCitizenFeedback(tx, {
        ward: args.ward ?? null,
        channel: args.channel ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({
      operation: 'list_citizen_feedback',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapFeedback);
  }

  async recordResolution(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RecordServiceResolutionInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceResolutionRecordType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to record service resolutions.');
    }
    const reportedAt = new Date(input.reportedResolutionAt);
    if (Number.isNaN(reportedAt.getTime())) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid reportedResolutionAt timestamp.');
    }

    const corrId = correlationId ?? `svc-res-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      resolutionRef: input.resolutionRef,
      serviceRequestId: input.serviceRequestId,
      workOrderId: input.workOrderId ?? null,
      reportedResolutionAt: input.reportedResolutionAt,
      reportedSummary: input.reportedSummary,
      contractorRef: input.contractorRef ?? null,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const requestHash = computeRequestHash('recordServiceResolution', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, requestHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different resolution payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            return {
              ...cached,
              reportedResolutionAt:
                typeof cached['reportedResolutionAt'] === 'string'
                  ? new Date(cached['reportedResolutionAt'])
                  : new Date(),
              verifiedAt: typeof cached['verifiedAt'] === 'string' ? new Date(cached['verifiedAt']) : null,
            } as unknown as ServiceResolutionRecordType;
          }
        }

        const row = await this.repo.recordResolution(tx, {
          resolutionRef: input.resolutionRef,
          serviceRequestId: input.serviceRequestId,
          workOrderId: input.workOrderId ?? null,
          reportedResolutionAt: reportedAt,
          reportedBy: principal.subject,
          reportedSummary: input.reportedSummary,
          contractorRef: input.contractorRef ?? null,
          contractorName: input.contractorName ?? null,
          isSynthetic: input.isSynthetic || tenant.isDemo,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'service.resolution.recorded',
          objectType: 'ServiceResolution',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            resolutionRef: row.resolutionRef,
            serviceRequestRef: row.serviceRequest.externalReference,
            contractorRef: row.contractorRef,
            verificationStatus: row.verificationStatus,
          },
        });

        const mapped = mapResolution(row);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });

      recordServiceOperation({
        operation: 'record_resolution',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordServiceOperation({
        operation: 'record_resolution',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async attachCompletionEvidence(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AttachServiceCompletionEvidenceInput,
    correlationId?: string,
  ): Promise<CompletionEvidenceRecordType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to attach completion evidence.');
    }
    const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();
    if (Number.isNaN(capturedAt.getTime())) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid capturedAt timestamp.');
    }

    const corrId = correlationId ?? `svc-evd-${randomUUID()}`;
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.attachCompletionEvidence(tx, {
          serviceResolutionId: input.serviceResolutionId,
          workOrderId: input.workOrderId ?? null,
          documentId: input.documentId ?? null,
          evidenceType: input.evidenceType,
          title: input.title,
          description: input.description ?? null,
          externalReference: input.externalReference ?? null,
          evidenceSha256: input.evidenceSha256 ?? null,
          capturedAt,
          capturedBy: principal.subject,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          isSynthetic: input.isSynthetic || tenant.isDemo,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'service.completion_evidence.attached',
          objectType: 'CompletionEvidence',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            serviceResolutionId: row.serviceResolutionId,
            evidenceType: row.evidenceType,
            documentId: row.documentId,
          },
        });
        return mapEvidence(row);
      });

      recordServiceOperation({
        operation: 'attach_completion_evidence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordServiceOperation({
        operation: 'attach_completion_evidence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async reviewCompletionEvidence(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ReviewServiceCompletionEvidenceInput,
    correlationId?: string,
  ): Promise<CompletionEvidenceRecordType> {
    if (!ability.can('verify', 'ServiceRequest')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Reviewing completion evidence requires the service:verify permission.',
      );
    }
    const corrId = correlationId ?? `svc-evd-rev-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.reviewCompletionEvidence(tx, {
          evidenceId: input.evidenceId,
          reviewStatus: input.reviewStatus,
          reviewedBy: principal.subject,
          reviewNote: input.reviewNote,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'service.completion_evidence.reviewed',
          objectType: 'CompletionEvidence',
          objectId: row.id,
          correlationId: corrId,
          diff: { reviewStatus: row.reviewStatus, serviceResolutionId: row.serviceResolutionId },
        });
        return mapEvidence(row);
      });
      recordServiceOperation({
        operation: 'review_completion_evidence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return updated;
    } catch (err) {
      recordServiceOperation({
        operation: 'review_completion_evidence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async verifyResolution(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: VerifyServiceResolutionInput,
    correlationId?: string,
  ): Promise<ServiceResolutionRecordType> {
    if (!ability.can('verify', 'ServiceRequest')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Independent resolution verification requires the service:verify permission.',
      );
    }
    const corrId = correlationId ?? `svc-ver-${randomUUID()}`;
    const start = Date.now();
    try {
      const verified = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.verifyResolution(tx, {
          resolutionId: input.resolutionId,
          expectedVersion: input.expectedVersion,
          targetStatus: input.targetStatus,
          verifiedBy: principal.subject,
          verificationNote: input.verificationNote,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: `service.resolution.${row.verificationStatus}`,
          objectType: 'ServiceResolution',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            resolutionRef: row.resolutionRef,
            reportedBy: row.reportedBy,
            verifiedBy: row.verifiedBy,
            verificationStatus: row.verificationStatus,
            isVerifiedResolution: row.isVerifiedResolution,
            version: row.version,
          },
        });
        return mapResolution(row);
      });

      recordServiceVerification({ decision: input.targetStatus });
      recordServiceOperation({
        operation: 'verify_resolution',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return verified;
    } catch (err) {
      recordServiceOperation({
        operation: 'verify_resolution',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceVerificationSodError) {
        recordServiceVerification({ decision: 'sod_blocked' });
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.authorisation,
          eventType: 'service.resolution.sod_violation',
          actor: principal.subject,
          outcome: SecurityEventOutcome.denied,
          resource: `ServiceResolution:${input.resolutionId}`,
          correlationId: corrId,
        });
        throw m360Error(M360ErrorCode.Forbidden, err.message);
      }
      if (err instanceof ServiceEvidenceRequiredError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof ServiceResolutionConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async detectRepeatFailures(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    correlationId?: string,
  ): Promise<ServiceRepeatFailureType[]> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to execute repeat-failure detection.');
    }
    const corrId = correlationId ?? `svc-rf-${randomUUID()}`;
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, async (tx) => {
      const detected = await this.repo.detectAndSyncRepeatFailures(tx);
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'service.repeat_failures.detected',
        objectType: 'RepeatFailure',
        objectId: tx.tenantId,
        correlationId: corrId,
        diff: { clustersDetected: detected.length, indicatorOnly: true },
      });
      return detected;
    });
    recordServiceOperation({
      operation: 'detect_repeat_failures',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapRepeatFailure);
  }

  async updateRepeatFailureStatus(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateServiceRepeatFailureStatusInput,
    correlationId?: string,
  ): Promise<ServiceRepeatFailureType> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to update repeat-failure review status.',
      );
    }
    const corrId = correlationId ?? `svc-rf-upd-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.updateRepeatFailureStatus(tx, {
          repeatFailureId: input.repeatFailureId,
          expectedVersion: input.expectedVersion,
          status: input.status,
          reviewedBy: principal.subject,
          reviewNote: input.reviewNote,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'service.repeat_failure.status_updated',
          objectType: 'RepeatFailure',
          objectId: row.id,
          correlationId: corrId,
          diff: { clusterKey: row.clusterKey, status: row.status, version: row.version },
        });
        return mapRepeatFailure(row);
      });
      recordServiceOperation({
        operation: 'update_repeat_failure_status',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return updated;
    } catch (err) {
      recordServiceOperation({
        operation: 'update_repeat_failure_status',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceResolutionConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async computePerformanceRollups(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ComputeServicePerformanceRollupsInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServicePerformanceRowType[]> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to compute service performance rollups.',
      );
    }
    const corrId = correlationId ?? `svc-perf-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      periodCode: input.periodCode ?? null,
      asOf: input.asOf ?? null,
    };

    const rows = await this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey) {
        const requestHash = computeRequestHash('computeServicePerformanceRollups', plainPayload);
        const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, requestHash);
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key was previously used with a different performance rollup payload.',
          );
        }
        if (decision.kind === 'replay') {
          const cached = decision.response as Array<Record<string, unknown>>;
          return cached.map(
            (r) =>
              ({
                ...r,
                computedAt: typeof r['computedAt'] === 'string' ? new Date(r['computedAt']) : new Date(),
              }) as unknown as ServicePerformanceRowType,
          );
        }
      }

      const saved = await this.repo.computeAndPersistPerformanceRollups(tx, {
        periodCode: input.periodCode ?? null,
        asOfIso: input.asOf ?? null,
        actorSubject: principal.subject,
      });
      const mapped = saved.map(mapPerf);

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'service.performance_rollups.computed',
        objectType: 'ServicePerformance',
        objectId: tx.tenantId,
        correlationId: corrId,
        diff: {
          periodCode: mapped[0]?.periodCode ?? null,
          scopesPersisted: mapped.length,
        },
      });

      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
      }
      return mapped;
    });

    recordServiceOperation({
      operation: 'compute_performance_rollups',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows;
  }

  async recordCitizenFeedback(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RecordServiceCitizenFeedbackInput,
    correlationId?: string,
  ): Promise<ServiceCitizenFeedbackType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to record citizen feedback.');
    }
    const corrId = correlationId ?? `svc-fb-${randomUUID()}`;
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.recordCitizenFeedback(tx, {
          feedbackRef: input.feedbackRef,
          serviceRequestId: input.serviceRequestId,
          serviceResolutionId: input.serviceResolutionId ?? null,
          channel: input.channel,
          rating: input.rating,
          resolutionConfirmedByCitizen: input.resolutionConfirmedByCitizen ?? null,
          commentRedacted: input.commentRedacted ?? null,
          ward: input.ward ?? null,
          submittedAt: new Date(),
          isSynthetic: input.isSynthetic || tenant.isDemo,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'service.citizen_feedback.recorded',
          objectType: 'CitizenFeedback',
          objectId: row.id,
          correlationId: corrId,
          diff: { feedbackRef: row.feedbackRef, channel: row.channel, rating: row.rating },
        });
        return mapFeedback(row);
      });
      recordServiceOperation({
        operation: 'record_citizen_feedback',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordServiceOperation({
        operation: 'record_citizen_feedback',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ServiceControlTowerEntityNotFoundError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async listReports(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: ServiceReportsArgs,
  ): Promise<Connection<ServiceReportJobType>> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Service reports.');
    }
    let afterCreatedAt: Date | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterCreatedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.exportRepo.list(tx, {
        requestedBy: ability.can('read', 'AuditEvent') ? null : principal.subject,
        status: args.status ?? null,
        datasetPrefix: 'service_',
        first: args.first,
        afterCreatedAt,
      }),
    );

    const edges = items.map((job) => ({
      cursor: encodeCursor(job.createdAt.toISOString()),
      node: mapReportJob(job),
    }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async requestReport(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RequestServiceReportInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ServiceReportJobType> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to request M360 Service reports.');
    }
    const filterJson: Record<string, unknown> = {
      ...(input.periodCode ? { periodCode: input.periodCode } : {}),
      includeSynthetic: tenant.isDemo,
    };

    const requestHash = idempotencyKey
      ? computeRequestHash('requestServiceReport', {
          dataset: input.dataset,
          format: input.format,
          filter: filterJson,
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<ServiceReportJobType>(
          tx,
          idempotencyKey,
          requestHash,
        );
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key already used with a different Service report payload.',
          );
        }
        if (decision.kind === 'replay') {
          const cached = decision.response as unknown as Record<string, unknown>;
          return {
            ...cached,
            createdAt: typeof cached['createdAt'] === 'string' ? new Date(cached['createdAt']) : new Date(),
            completedAt: typeof cached['completedAt'] === 'string' ? new Date(cached['completedAt']) : null,
          } as unknown as ServiceReportJobType;
        }
      }

      const job = await this.exportRepo.create(tx, {
        requestedBy: principal.subject,
        dataset: input.dataset,
        format: input.format,
        filterJson,
        correlationId,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'service.report_requested',
        objectType: 'ExportJob',
        objectId: job.id,
        diff: { dataset: job.dataset, format: job.format, periodCode: input.periodCode ?? null },
        correlationId,
      });

      await this.outboxRepo.publish(tx, {
        topic: 'export.requested',
        payload: { exportJobId: job.id, dataset: job.dataset, format: job.format },
        correlationId,
      });

      const result = mapReportJob(job);
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, result);
      }
      return result;
    });
  }

  async downloadServiceReport(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    exportJobId: string,
  ): Promise<{ filename: string; contentType: string; sha256: string; bytes: Buffer }> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to download M360 Service reports.');
    }
    const { job, doc } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const found = await this.exportRepo.findById(tx, exportJobId);
      if (!found || !found.dataset.startsWith('service_') || !found.documentId) {
        return { job: null, doc: null };
      }
      const d = await this.docRepo.findById(tx, found.documentId);
      return { job: found, doc: d };
    });

    if (!job || job.status !== 'completed' || !doc) {
      throw m360Error(M360ErrorCode.NotFound, 'Service report artifact is not available yet.');
    }

    const bytes = await this.storage.getBytesByTenantKey(tenant.id, doc.storageKey);
    if (!bytes) {
      throw m360Error(M360ErrorCode.NotFound, 'Service report payload not found in object storage.');
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== doc.sha256) {
      throw m360Error(M360ErrorCode.Internal, 'Service report integrity verification failed.');
    }
    return {
      filename: doc.filename,
      contentType: doc.contentType,
      sha256: doc.sha256,
      bytes,
    };
  }
}
