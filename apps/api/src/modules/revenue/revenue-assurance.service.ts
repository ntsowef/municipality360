import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  DocumentRepository,
  ExportJobRepository,
  ExposureConcurrencyError,
  ExposureTransitionError,
  IdempotencyRepository,
  OutboxRepository,
  RevenueAssuranceRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type ExportJob,
  type FinancialExposureWithRelations,
  type RevenueAssessment,
  type RevenueRecoveryWithRelations,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { RevenueRecoveryValidationError, RevenueSegregationOfDutiesError } from '@m360/revenue-engine';
import type { TenantObjectStorage } from '@m360/storage';
import { recordRevenueOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AdvanceRevenueExposureStageInput,
  RecordRevenueRecoveryInput,
  RequestRevenueReportInput,
  RevenueAssessmentsArgs,
  RevenueAssessmentType,
  RevenueAssuranceRunResultType,
  RevenueControlTowerArgs,
  RevenueControlTowerType,
  RevenueExposuresArgs,
  RevenueFinancialExposureType,
  RevenueRecoveriesArgs,
  RevenueRecoveryType,
  RevenueReportJobType,
  RevenueReportsArgs,
  RunRevenueAssuranceAssessmentInput,
  VerifyRevenueRecoveryInput,
} from './revenue-sprint3.types.js';

function mapAssessment(row: RevenueAssessment): RevenueAssessmentType {
  return {
    id: row.id,
    assessmentRef: row.assessmentRef,
    periodCode: row.periodCode,
    status: row.status,
    totalFindings: row.totalFindings,
    overlapGroupCount: row.overlapGroupCount,
    suppressedFindingCount: row.suppressedFindingCount,
    grossExposureZar: row.grossExposureZar.toFixed(2),
    netDeduplicatedExposureZar: row.netDeduplicatedExposureZar.toFixed(2),
    overlapSuppressedZar: row.overlapSuppressedZar.toFixed(2),
    exceptionsRaisedCount: row.exceptionsRaisedCount,
    assessedBy: row.assessedBy,
    assessedAt: row.assessedAt,
    correlationId: row.correlationId,
    isSynthetic: row.isSynthetic,
  };
}

function mapExposure(row: FinancialExposureWithRelations): RevenueFinancialExposureType {
  return {
    id: row.id,
    periodCode: row.billingPeriod.periodCode,
    findingFingerprint: row.findingFingerprint,
    overlapGroupKey: row.overlapGroupKey,
    category: row.category,
    severity: row.severity,
    ruleCode: row.ruleCode,
    primaryEntityType: row.primaryEntityType,
    primaryEntityRef: row.primaryEntityRef,
    stage: row.stage,
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    meterId: row.meterId,
    meterNumber: row.meter?.meterNumber ?? null,
    billingRef: row.billingRecord?.billingRef ?? null,
    exceptionId: row.exceptionId,
    exceptionRef: row.exception?.exceptionRef ?? null,
    exceptionStatus: row.exception?.status ?? null,
    expectedAmountInclVatZar: row.expectedAmountInclVatZar ? row.expectedAmountInclVatZar.toFixed(2) : null,
    actualAmountInclVatZar: row.actualAmountInclVatZar ? row.actualAmountInclVatZar.toFixed(2) : null,
    grossExposureZar: row.grossExposureZar.toFixed(2),
    deduplicatedExposureZar: row.deduplicatedExposureZar.toFixed(2),
    isPrimaryInOverlapGroup: row.isPrimaryInOverlapGroup,
    supersededByFingerprint: row.supersededByFingerprint,
    summary: row.summary,
    indicatorOnly: row.indicatorOnly,
    investigatedBy: row.investigatedBy,
    investigatedAt: row.investigatedAt,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt,
    authorisedBy: row.authorisedBy,
    authorisedAt: row.authorisedAt,
    erpCorrectionRef: row.erpCorrectionRef,
    stageNote: row.stageNote,
    version: row.version,
    isSynthetic: row.isSynthetic,
    recoveries: row.recoveries.map((r) => ({
      id: r.id,
      recoveryRef: r.recoveryRef,
      status: r.status,
      confirmedRecoverableAmountZar: r.confirmedRecoverableAmountZar.toFixed(2),
      actualRecoveredAmountZar: r.actualRecoveredAmountZar.toFixed(2),
      recordedBy: r.recordedBy,
      verifiedBy: r.verifiedBy,
    })),
  };
}

function mapRecovery(row: RevenueRecoveryWithRelations): RevenueRecoveryType {
  return {
    id: row.id,
    recoveryRef: row.recoveryRef,
    periodCode: row.billingPeriod.periodCode,
    financialExposureId: row.financialExposureId,
    exposureEntityRef: row.financialExposure.primaryEntityRef,
    exposureCategory: row.financialExposure.category,
    exposureStage: row.financialExposure.stage,
    exposureDeduplicatedZar: row.financialExposure.deduplicatedExposureZar.toFixed(2),
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    status: row.status,
    confirmedBillingErrorZar: row.confirmedBillingErrorZar.toFixed(2),
    authorisedCorrectionZar: row.authorisedCorrectionZar.toFixed(2),
    verifiedAdjustmentZar: row.verifiedAdjustmentZar.toFixed(2),
    confirmedRecoverableAmountZar: row.confirmedRecoverableAmountZar.toFixed(2),
    actualRecoveredAmountZar: row.actualRecoveredAmountZar.toFixed(2),
    erpAdjustmentRef: row.erpAdjustmentRef,
    evidenceSummary: row.evidenceSummary,
    recordedBy: row.recordedBy,
    recordedAt: row.recordedAt,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    verificationNote: row.verificationNote,
    version: row.version,
    isSynthetic: row.isSynthetic,
  };
}

function mapReportJob(job: ExportJob): RevenueReportJobType {
  return {
    id: job.id,
    dataset: job.dataset,
    format: job.format,
    status: job.status,
    requestedBy: job.requestedBy,
    documentId: job.documentId,
    rowCount: job.rowCount,
    errorSummary: job.errorSummary,
    downloadPath: job.status === 'completed' ? `/api/v1/revenue/reports/${job.id}/download` : null,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

/**
 * Application service for Phase 4A Sprint 3 — Revenue Control Tower, Overlap-Deduplicated
 * Financial Exposure Lifecycle, Independently Verified Revenue Recovery (with dual-layer SoD),
 * Shared Exception materialisation, and OWASP-safe CSV/XLSX Assurance Reports.
 */
@Injectable()
export class RevenueAssuranceService {
  private readonly repo = new RevenueAssuranceRepository();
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
    args: RevenueControlTowerArgs,
  ): Promise<RevenueControlTowerType> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view the M360 Revenue Control Tower.',
      );
    }
    const start = Date.now();
    try {
      const summary = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.getRevenueControlTower(tx, { periodCode: args.periodCode ?? null }),
      );
      recordRevenueOperation({ operation: 'control_tower', outcome: 'ok', durationMs: Date.now() - start });
      return summary;
    } catch (err) {
      recordRevenueOperation({
        operation: 'control_tower',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async listAssessments(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueAssessmentsArgs,
  ): Promise<Connection<RevenueAssessmentType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to list revenue assessments.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listAssessments(tx, {
        first: args.first,
        afterId,
        periodCode: args.periodCode ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: mapAssessment(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async listExposures(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueExposuresArgs,
  ): Promise<Connection<RevenueFinancialExposureType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view financial exposures.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listExposures(tx, {
        first: args.first,
        afterId,
        periodCode: args.periodCode ?? null,
        stage: args.stage ?? null,
        category: args.category ?? null,
        primaryOnly: args.primaryOnly,
        search: args.search ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: mapExposure(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async listRecoveries(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueRecoveriesArgs,
  ): Promise<Connection<RevenueRecoveryType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view revenue recoveries.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listRecoveries(tx, {
        first: args.first,
        afterId,
        periodCode: args.periodCode ?? null,
        status: args.status ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: mapRecovery(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null } };
  }

  async runAssuranceAssessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunRevenueAssuranceAssessmentInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<RevenueAssuranceRunResultType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to run revenue assurance assessments.',
      );
    }
    const corrId = correlationId ?? `rev-asmt-${randomUUID()}`;
    const start = Date.now();
    const requestHash = idempotencyKey
      ? computeRequestHash('runRevenueAssuranceAssessment', {
          periodCode: input.periodCode,
          raiseExceptions: input.raiseExceptions,
          prolongedEstimateThreshold: input.prolongedEstimateThreshold ?? null,
          tariffVarianceToleranceZar: input.tariffVarianceToleranceZar ?? null,
        })
      : undefined;

    try {
      const outcome = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey && requestHash) {
          const decision = await this.idempotencyRepo.begin<RevenueAssuranceRunResultType>(
            tx,
            idempotencyKey,
            requestHash,
          );
          if (decision.kind === 'replay') return decision.response;
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was already used with a different assurance assessment payload.',
            );
          }
        }

        const persisted = await this.repo.persistAssessmentAndExposures(tx, {
          periodCode: input.periodCode,
          assessedBy: principal.subject,
          correlationId: corrId,
          raiseExceptions: input.raiseExceptions,
          reconciliationOptions: {
            ...(input.prolongedEstimateThreshold != null
              ? { prolongedEstimateThreshold: input.prolongedEstimateThreshold }
              : {}),
            ...(input.tariffVarianceToleranceZar != null
              ? { tariffVarianceToleranceZar: input.tariffVarianceToleranceZar }
              : {}),
          },
        });
        if (!persisted) {
          throw m360Error(M360ErrorCode.NotFound, `Billing period "${input.periodCode}" was not found.`);
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'revenue.assessment.completed',
          objectType: 'RevenueAssessment',
          objectId: persisted.assessment.id,
          correlationId: corrId,
          diff: {
            assessmentRef: persisted.assessment.assessmentRef,
            periodCode: persisted.assessment.periodCode,
            totalFindings: persisted.assessment.totalFindings,
            grossExposureZar: persisted.assessment.grossExposureZar.toFixed(2),
            netDeduplicatedExposureZar: persisted.assessment.netDeduplicatedExposureZar.toFixed(2),
            overlapSuppressedZar: persisted.assessment.overlapSuppressedZar.toFixed(2),
            exceptionsCreated: persisted.exceptionsCreated,
            exceptionsDeduplicated: persisted.exceptionsDeduplicated,
          },
        });

        const response: RevenueAssuranceRunResultType = {
          assessment: mapAssessment(persisted.assessment),
          exposuresPersisted: persisted.exposuresPersisted,
          exceptionsCreated: persisted.exceptionsCreated,
          exceptionsDeduplicated: persisted.exceptionsDeduplicated,
        };

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, response);
        }
        return response;
      });

      recordRevenueOperation({
        operation: 'run_assurance_assessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return outcome;
    } catch (err) {
      recordRevenueOperation({
        operation: 'run_assurance_assessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async advanceExposureStage(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AdvanceRevenueExposureStageInput,
    correlationId?: string,
  ): Promise<RevenueFinancialExposureType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to progress financial exposures.');
    }
    const corrId = correlationId ?? `rev-stage-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.advanceExposureStage(tx, {
          exposureId: input.exposureId,
          expectedVersion: input.expectedVersion,
          targetStage: input.targetStage,
          actorSubject: principal.subject,
          note: input.note ?? null,
          erpCorrectionRef: input.erpCorrectionRef ?? null,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'revenue.exposure.stage_advanced',
          objectType: 'FinancialExposure',
          objectId: res.id,
          correlationId: corrId,
          diff: {
            stage: res.stage,
            version: res.version,
            erpCorrectionRef: res.erpCorrectionRef,
            deduplicatedExposureZar: res.deduplicatedExposureZar.toFixed(2),
          },
        });
        return res;
      });
      recordRevenueOperation({
        operation: 'advance_exposure',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapExposure(updated);
    } catch (err) {
      recordRevenueOperation({
        operation: 'advance_exposure',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ExposureConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof ExposureTransitionError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }
  }

  async recordRecovery(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RecordRevenueRecoveryInput,
    correlationId?: string,
  ): Promise<RevenueRecoveryType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to record revenue recovery claims.');
    }
    const corrId = correlationId ?? `rev-rec-${randomUUID()}`;
    const start = Date.now();
    try {
      const created = await this.tenancy.runInTenant(tenant, async (tx) => {
        const rec = await this.repo.recordRecoveryClaim(tx, {
          financialExposureId: input.financialExposureId,
          confirmedBillingErrorZar: input.confirmedBillingErrorZar,
          authorisedCorrectionZar: input.authorisedCorrectionZar,
          erpAdjustmentRef: input.erpAdjustmentRef,
          evidenceSummary: input.evidenceSummary,
          recordedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'revenue.recovery.recorded',
          objectType: 'RevenueRecovery',
          objectId: rec.id,
          correlationId: corrId,
          diff: {
            recoveryRef: rec.recoveryRef,
            financialExposureId: rec.financialExposureId,
            confirmedBillingErrorZar: rec.confirmedBillingErrorZar.toFixed(2),
            authorisedCorrectionZar: rec.authorisedCorrectionZar.toFixed(2),
            erpAdjustmentRef: rec.erpAdjustmentRef,
            status: rec.status,
          },
        });
        return rec;
      });
      recordRevenueOperation({ operation: 'record_recovery', outcome: 'ok', durationMs: Date.now() - start });
      return mapRecovery(created);
    } catch (err) {
      recordRevenueOperation({
        operation: 'record_recovery',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof ExposureTransitionError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }
  }

  async verifyRecovery(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: VerifyRevenueRecoveryInput,
    correlationId?: string,
  ): Promise<RevenueRecoveryType> {
    if (!ability.can('verify', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Independent revenue recovery verification requires the revenue:verify permission.',
      );
    }
    const corrId = correlationId ?? `rev-ver-${randomUUID()}`;
    const start = Date.now();
    try {
      const verified = await this.tenancy.runInTenant(tenant, async (tx) => {
        const rec = await this.repo.verifyRecovery(tx, {
          recoveryId: input.recoveryId,
          expectedVersion: input.expectedVersion,
          verifierSubject: principal.subject,
          verifiedAdjustmentZar: input.verifiedAdjustmentZar,
          confirmedRecoverableAmountZar: input.confirmedRecoverableAmountZar,
          actualRecoveredAmountZar: input.actualRecoveredAmountZar,
          verificationNote: input.verificationNote,
          reject: input.reject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: input.reject ? 'revenue.recovery.rejected' : 'revenue.recovery.verified',
          objectType: 'RevenueRecovery',
          objectId: rec.id,
          correlationId: corrId,
          diff: {
            recoveryRef: rec.recoveryRef,
            status: rec.status,
            recordedBy: rec.recordedBy,
            verifiedBy: rec.verifiedBy,
            verifiedAdjustmentZar: rec.verifiedAdjustmentZar.toFixed(2),
            confirmedRecoverableAmountZar: rec.confirmedRecoverableAmountZar.toFixed(2),
            actualRecoveredAmountZar: rec.actualRecoveredAmountZar.toFixed(2),
          },
        });
        return rec;
      });
      recordRevenueOperation({ operation: 'verify_recovery', outcome: 'ok', durationMs: Date.now() - start });
      return mapRecovery(verified);
    } catch (err) {
      recordRevenueOperation({
        operation: 'verify_recovery',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof RevenueSegregationOfDutiesError) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.authorisation,
          eventType: 'revenue.recovery.sod_violation',
          actor: principal.subject,
          outcome: SecurityEventOutcome.denied,
          resource: `RevenueRecovery:${input.recoveryId}`,
          correlationId: corrId,
        });
        throw m360Error(M360ErrorCode.Forbidden, err.message);
      }
      if (err instanceof ExposureConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof ExposureTransitionError || err instanceof RevenueRecoveryValidationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }
  }

  async listReports(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: RevenueReportsArgs,
  ): Promise<Connection<RevenueReportJobType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Revenue reports.');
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
        datasetPrefix: 'revenue_',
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
    input: RequestRevenueReportInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<RevenueReportJobType> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to request M360 Revenue reports.');
    }
    const filterJson: Record<string, unknown> = {
      ...(input.periodCode ? { periodCode: input.periodCode } : {}),
      includeSynthetic: tenant.isDemo,
    };

    const requestHash = idempotencyKey
      ? computeRequestHash('requestRevenueReport', {
          dataset: input.dataset,
          format: input.format,
          filter: filterJson,
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<RevenueReportJobType>(
          tx,
          idempotencyKey,
          requestHash,
        );
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key already used with a different Revenue report payload.',
          );
        }
        if (decision.kind === 'replay') return decision.response;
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
        action: 'revenue.report_requested',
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

  async downloadRevenueReport(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    exportJobId: string,
  ): Promise<{ filename: string; contentType: string; sha256: string; bytes: Buffer }> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to download M360 Revenue reports.');
    }
    const { job, doc } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const found = await this.exportRepo.findById(tx, exportJobId);
      if (!found || !found.dataset.startsWith('revenue_') || !found.documentId) {
        return { job: null, doc: null };
      }
      const d = await this.docRepo.findById(tx, found.documentId);
      return { job: found, doc: d };
    });

    if (!job || job.status !== 'completed' || !doc) {
      throw m360Error(M360ErrorCode.NotFound, 'Revenue report artifact is not available yet.');
    }

    const bytes = await this.storage.getBytesByTenantKey(tenant.id, doc.storageKey);
    if (!bytes) {
      throw m360Error(M360ErrorCode.NotFound, 'Revenue report payload not found in object storage.');
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== doc.sha256) {
      throw m360Error(M360ErrorCode.Internal, 'Revenue report integrity verification failed.');
    }
    return {
      filename: doc.filename,
      contentType: doc.contentType,
      sha256: doc.sha256,
      bytes,
    };
  }
}
