import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  IndigentAssessmentRepository,
  IndigentAssessmentSodError,
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type EligibilityAssessmentWithRelations,
  type FieldVerificationWithRelations,
  type IncomeDeclarationWithRelations,
  type SocioeconomicAssessmentWithRelations,
  type VerificationRequestWithRelations,
} from '@m360/database';
import { generateSyntheticIndigentSprint8Dataset, maskPersonalName } from '@m360/indigent-engine';
import type { AppAbility } from '@m360/permissions';
import { recordIndigentAssessment, recordIndigentOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CompleteFieldVerificationInput,
  ImportSyntheticIndigentSprint8Input,
  IndigentAssessmentSummaryType,
  IndigentByApplicationArgs,
  IndigentEligibilityAssessmentType,
  IndigentEligibilityAssessmentsArgs,
  IndigentEligibilityCriterionResultType,
  IndigentFieldVerificationType,
  IndigentFieldVerificationsArgs,
  IndigentIncomeDeclarationType,
  IndigentSocioeconomicAssessmentType,
  IndigentSprint8SyntheticImportResultType,
  IndigentVerificationRequestType,
  IndigentVerificationRequestsArgs,
  RecordIncomeDeclarationInput,
  RequestExternalVerificationInput,
  ReviewEligibilityAssessmentInput,
  RunIndigentAssessmentInput,
  ScheduleFieldVerificationInput,
  VerifyApplicationDocumentInput,
} from './indigent-assessment.types.js';

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

function recordObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapCriteriaResults(value: unknown): IndigentEligibilityCriterionResultType[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      criteriaCode: typeof item['criteriaCode'] === 'string' ? item['criteriaCode'] : '',
      category: typeof item['category'] === 'string' ? item['category'] : '',
      name: typeof item['name'] === 'string' ? item['name'] : '',
      isMandatory: Boolean(item['isMandatory']),
      status: typeof item['status'] === 'string' ? item['status'] : '',
      detail: typeof item['detail'] === 'string' ? item['detail'] : '',
    }));
}

function mapIncomeDeclaration(row: IncomeDeclarationWithRelations): IndigentIncomeDeclarationType {
  return {
    id: row.id,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    householdMemberId: row.householdMemberId,
    memberRef: row.householdMember?.memberRef ?? null,
    memberNameMasked: row.householdMember ? maskPersonalName(row.householdMember.fullNameDisplay) : null,
    declarationRef: row.declarationRef,
    sourceType: row.sourceType,
    declaredMonthlyAmountZar: row.declaredMonthlyAmountZar ? row.declaredMonthlyAmountZar.toFixed(2) : null,
    documentId: row.documentId,
    documentFilename: row.document?.filename ?? null,
    documentVerificationStatus: row.documentVerificationStatus,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    notes: row.notes,
    recordedBy: row.recordedBy,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdAt: row.createdAt,
  };
}

function mapSocioeconomicAssessment(
  row: SocioeconomicAssessmentWithRelations,
): IndigentSocioeconomicAssessmentType {
  return {
    id: row.id,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    assessmentRef: row.assessmentRef,
    declaredHouseholdSize: row.declaredHouseholdSize,
    recordedMemberCount: row.recordedMemberCount,
    totalDeclaredMonthlyIncomeZar: row.totalDeclaredMonthlyIncomeZar
      ? row.totalDeclaredMonthlyIncomeZar.toFixed(2)
      : null,
    undeclaredMemberCount: row.undeclaredMemberCount,
    minorCount: row.minorCount,
    pensionerCount: row.pensionerCount,
    disabledCount: row.disabledCount,
    grantRecipientCount: row.grantRecipientCount,
    workingAgeAdultCount: row.workingAgeAdultCount,
    dependencyRatio: row.dependencyRatio ? row.dependencyRatio.toFixed(4) : null,
    vulnerabilityBand: row.vulnerabilityBand,
    vulnerabilityFactors: stringArray(row.vulnerabilityFactorsJson),
    dwellingAssessmentJson: recordObject(row.dwellingAssessmentJson),
    assessedBy: row.assessedBy,
    assessedAt: row.assessedAt,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapEligibilityAssessment(
  row: EligibilityAssessmentWithRelations,
): IndigentEligibilityAssessmentType {
  return {
    id: row.id,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    householdRef: row.application.household.householdRef,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    assessmentRef: row.assessmentRef,
    policySnapshotSha256: row.policySnapshotSha256,
    assessmentSnapshotSha256: row.assessmentSnapshotSha256,
    totalAssessedMonthlyIncomeZar: row.totalAssessedMonthlyIncomeZar
      ? row.totalAssessedMonthlyIncomeZar.toFixed(2)
      : null,
    policyIncomeThresholdZar: row.policyIncomeThresholdZar.toFixed(2),
    propertyMarketValuationZar: row.propertyMarketValuationZar
      ? row.propertyMarketValuationZar.toFixed(2)
      : null,
    policyPropertyValueThresholdZar: row.policyPropertyValueThresholdZar
      ? row.policyPropertyValueThresholdZar.toFixed(2)
      : null,
    hasMissingIncomeData: row.hasMissingIncomeData,
    hasUnavailableExternalVerification: row.hasUnavailableExternalVerification,
    criteriaResults: mapCriteriaResults(row.criteriaResultsJson),
    recommendedOutcome: row.recommendedOutcome,
    summaryReason: row.summaryReason,
    requiresAuthorisedReview: row.requiresAuthorisedReview,
    indicatorOnly: row.indicatorOnly,
    assessedBy: row.assessedBy,
    assessedAt: row.assessedAt,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapVerificationRequest(row: VerificationRequestWithRelations): IndigentVerificationRequestType {
  return {
    id: row.id,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    subjectMemberId: row.subjectMemberId,
    requestRef: row.requestRef,
    providerType: row.providerType,
    subjectRefMasked: row.subjectRefMasked,
    authorisationBasis: row.authorisationBasis,
    isSimulatedAdapter: row.isSimulatedAdapter,
    status: row.status,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt,
    completedAt: row.completedAt,
    correlationId: row.correlationId,
    isSynthetic: row.isSynthetic,
    results: row.results.map((r) => ({
      id: r.id,
      verificationRequestId: r.verificationRequestId,
      outcome: r.outcome,
      providerAvailable: r.providerAvailable,
      autoRejectionProhibited: r.autoRejectionProhibited,
      summaryMessage: r.summaryMessage,
      evidencePayloadJson: recordObject(r.evidencePayloadJson),
      receivedAt: r.receivedAt,
      reviewedBy: r.reviewedBy,
      reviewedAt: r.reviewedAt,
      isSynthetic: r.isSynthetic,
    })),
  };
}

function mapFieldVerification(row: FieldVerificationWithRelations): IndigentFieldVerificationType {
  return {
    id: row.id,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    visitRef: row.visitRef,
    assignedOfficer: row.assignedOfficer,
    scheduledDate: row.scheduledDate.toISOString().slice(0, 10),
    visitedAt: row.visitedAt,
    wardCode: row.wardCode,
    status: row.status,
    latitude: row.latitude ? Number(row.latitude.toFixed(6)) : null,
    longitude: row.longitude ? Number(row.longitude.toFixed(6)) : null,
    residencyConfirmed: row.residencyConfirmed,
    dwellingConfirmed: row.dwellingConfirmed,
    householdCompositionConfirmed: row.householdCompositionConfirmed,
    evidenceDocumentIds: stringArray(row.evidenceDocumentIds),
    fieldNotes: row.fieldNotes,
    completedBy: row.completedBy,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

@Injectable()
export class IndigentAssessmentService {
  private readonly repo = new IndigentAssessmentRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  async getAssessmentSummary(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
  ): Promise<IndigentAssessmentSummaryType> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading indigent assessment summary is not permitted.');
    }
    const start = Date.now();
    try {
      const summary = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getAssessmentSummary(tx));
      recordIndigentOperation({
        operation: 'assessment_summary',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (err) {
      recordIndigentOperation({
        operation: 'assessment_summary',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async listIncomeDeclarations(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentByApplicationArgs,
  ): Promise<IndigentIncomeDeclarationType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading income declarations is not permitted.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listIncomeDeclarations(tx, {
        applicationId: args.applicationId ?? null,
        limit: args.limit,
      }),
    );
    return rows.map(mapIncomeDeclaration);
  }

  async listSocioeconomicAssessments(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentByApplicationArgs,
  ): Promise<IndigentSocioeconomicAssessmentType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading socioeconomic assessments is not permitted.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listSocioeconomicAssessments(tx, {
        applicationId: args.applicationId ?? null,
        limit: args.limit,
      }),
    );
    return rows.map(mapSocioeconomicAssessment);
  }

  async listEligibilityAssessments(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentEligibilityAssessmentsArgs,
  ): Promise<IndigentEligibilityAssessmentType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading eligibility assessments is not permitted.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listEligibilityAssessments(tx, {
        applicationId: args.applicationId ?? null,
        outcome: args.outcome ?? null,
        limit: args.limit,
      }),
    );
    return rows.map(mapEligibilityAssessment);
  }

  async listVerificationRequests(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentVerificationRequestsArgs,
  ): Promise<IndigentVerificationRequestType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading verification requests is not permitted.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listVerificationRequests(tx, {
        applicationId: args.applicationId ?? null,
        providerType: args.providerType ?? null,
        status: args.status ?? null,
        limit: args.limit,
      }),
    );
    return rows.map(mapVerificationRequest);
  }

  async listFieldVerifications(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentFieldVerificationsArgs,
  ): Promise<IndigentFieldVerificationType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reading field verifications is not permitted.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listFieldVerifications(tx, {
        applicationId: args.applicationId ?? null,
        status: args.status ?? null,
        wardCode: args.wardCode ?? null,
        limit: args.limit,
      }),
    );
    return rows.map(mapFieldVerification);
  }

  async recordIncomeDeclaration(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RecordIncomeDeclarationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentIncomeDeclarationType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Recording income declarations is not permitted.');
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records cannot be written to production or non-demo tenant databases (AGENTS.md C7).',
      );
    }

    const corrId = correlationId ?? `ind-inc-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationId: input.applicationId,
      householdMemberId: input.householdMemberId ?? null,
      declarationRef: input.declarationRef.trim().toUpperCase(),
      sourceType: input.sourceType,
      declaredMonthlyAmountZar: input.declaredMonthlyAmountZar ?? null,
      documentId: input.documentId ?? null,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('recordIncomeDeclaration', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different income declaration payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listIncomeDeclarations(tx, {
                applicationId: input.applicationId,
                limit: 100,
              });
              const found = all.find((d) => d.id === id);
              if (found) return mapIncomeDeclaration(found);
            }
          }
        }

        const decl = await this.repo.recordIncomeDeclaration(tx, {
          applicationId: input.applicationId,
          householdMemberId: input.householdMemberId ?? null,
          declarationRef: input.declarationRef,
          sourceType: input.sourceType,
          declaredMonthlyAmountZar: input.declaredMonthlyAmountZar ?? null,
          documentId: input.documentId ?? null,
          documentVerificationStatus: input.documentVerificationStatus,
          notes: input.notes ?? null,
          recordedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.income_declaration.record',
          objectType: 'IncomeDeclaration',
          objectId: decl.id,
          correlationId: corrId,
          diff: {
            declarationRef: decl.declarationRef,
            sourceType: decl.sourceType,
            hasDeclaredAmount: decl.declaredMonthlyAmountZar !== null,
            documentVerificationStatus: decl.documentVerificationStatus,
          },
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: decl.id });
        }
        return mapIncomeDeclaration(decl);
      });

      recordIndigentOperation({
        operation: 'record_income_declaration',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'record_income_declaration',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async verifyApplicationDocument(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: VerifyApplicationDocumentInput,
    correlationId?: string,
  ): Promise<IndigentIncomeDeclarationType> {
    if (!ability.can('verify', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Verifying application documents requires indigent:verify.');
    }
    const corrId = correlationId ?? `ind-docv-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const decl = await this.repo.verifyApplicationDocument(tx, {
          incomeDeclarationId: input.incomeDeclarationId,
          documentVerificationStatus: input.documentVerificationStatus,
          documentId: input.documentId ?? null,
          notes: input.notes ?? null,
          verifiedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.document.verify',
          objectType: 'IncomeDeclaration',
          objectId: decl.id,
          correlationId: corrId,
          diff: {
            declarationRef: decl.declarationRef,
            documentId: decl.documentId,
            documentVerificationStatus: decl.documentVerificationStatus,
          },
        });
        return mapIncomeDeclaration(decl);
      });

      recordIndigentOperation({
        operation: 'verify_application_document',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return updated;
    } catch (err) {
      recordIndigentOperation({
        operation: 'verify_application_document',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async runSocioeconomicAssessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunIndigentAssessmentInput,
    correlationId?: string,
  ): Promise<IndigentSocioeconomicAssessmentType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Running socioeconomic assessments is not permitted.');
    }
    const corrId = correlationId ?? `ind-soc-${randomUUID()}`;
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.runSocioeconomicAssessment(tx, {
          applicationId: input.applicationId,
          assessmentRef: input.assessmentRef ?? null,
          assessedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.socioeconomic.assess',
          objectType: 'SocioeconomicAssessment',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            assessmentRef: row.assessmentRef,
            vulnerabilityBand: row.vulnerabilityBand,
            undeclaredMemberCount: row.undeclaredMemberCount,
          },
        });
        return mapSocioeconomicAssessment(row);
      });

      recordIndigentOperation({
        operation: 'run_socioeconomic_assessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'run_socioeconomic_assessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async runEligibilityAssessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunIndigentAssessmentInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentEligibilityAssessmentType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Running eligibility assessments is not permitted.');
    }
    const corrId = correlationId ?? `ind-elig-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationId: input.applicationId,
      assessmentRef: input.assessmentRef ?? null,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('runEligibilityAssessment', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different eligibility assessment payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listEligibilityAssessments(tx, {
                applicationId: input.applicationId,
                limit: 50,
              });
              const found = all.find((e) => e.id === id);
              if (found) return mapEligibilityAssessment(found);
            }
          }
        }

        const row = await this.repo.runEligibilityAssessment(tx, {
          applicationId: input.applicationId,
          assessmentRef: input.assessmentRef ?? null,
          assessedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.eligibility.assess',
          objectType: 'EligibilityAssessment',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            assessmentRef: row.assessmentRef,
            policyCode: row.policyVersion.policy.code,
            policyVersionNumber: row.policyVersion.versionNumber,
            recommendedOutcome: row.recommendedOutcome,
            hasMissingIncomeData: row.hasMissingIncomeData,
            hasUnavailableExternalVerification: row.hasUnavailableExternalVerification,
            assessmentSnapshotSha256: row.assessmentSnapshotSha256,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.eligibility_assessed',
          payload: {
            assessmentId: row.id,
            applicationId: row.applicationId,
            policyVersionId: row.policyVersionId,
            recommendedOutcome: row.recommendedOutcome,
            requiresAuthorisedReview: row.requiresAuthorisedReview,
            assessmentSnapshotSha256: row.assessmentSnapshotSha256,
          },
          correlationId: corrId,
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: row.id });
        }
        return mapEligibilityAssessment(row);
      });

      recordIndigentOperation({
        operation: 'run_eligibility_assessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentAssessment({ outcome: saved.recommendedOutcome });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'run_eligibility_assessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async reviewEligibilityAssessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ReviewEligibilityAssessmentInput,
    correlationId?: string,
  ): Promise<IndigentEligibilityAssessmentType> {
    if (!ability.can('verify', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Reviewing eligibility assessments requires indigent:verify.');
    }
    const corrId = correlationId ?? `ind-rev-${randomUUID()}`;
    const start = Date.now();
    try {
      const reviewed = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.reviewEligibilityAssessment(tx, {
          assessmentId: input.assessmentId,
          expectedVersion: input.expectedVersion,
          reviewedBy: principal.subject,
          reviewNote: input.reviewNote,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.eligibility.review',
          objectType: 'EligibilityAssessment',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            assessmentRef: row.assessmentRef,
            assessedBy: row.assessedBy,
            reviewedBy: row.reviewedBy,
            recommendedOutcome: row.recommendedOutcome,
          },
        });
        return mapEligibilityAssessment(row);
      });

      recordIndigentOperation({
        operation: 'review_eligibility_assessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return reviewed;
    } catch (err) {
      recordIndigentOperation({
        operation: 'review_eligibility_assessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentAssessmentSodError) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.authorisation,
          eventType: 'indigent.eligibility.sod_violation',
          actor: principal.subject,
          outcome: SecurityEventOutcome.denied,
          resource: `EligibilityAssessment:${input.assessmentId}`,
          correlationId: corrId,
        });
        throw m360Error(M360ErrorCode.Forbidden, err.message);
      }
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentConcurrencyError) throw m360Error(M360ErrorCode.Conflict, err.message);
      throw err;
    }
  }

  async requestExternalVerification(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RequestExternalVerificationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentVerificationRequestType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Requesting indigent verifications is not permitted.');
    }
    const corrId = correlationId ?? `ind-ver-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationId: input.applicationId,
      subjectMemberId: input.subjectMemberId ?? null,
      requestRef: input.requestRef.trim().toUpperCase(),
      providerType: input.providerType,
      simulateUnavailable: input.simulateUnavailable,
      simulateDiscrepancy: input.simulateDiscrepancy,
    };

    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('requestExternalVerification', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different verification request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listVerificationRequests(tx, {
                applicationId: input.applicationId,
                limit: 100,
              });
              const found = all.find((r) => r.id === id);
              if (found) return mapVerificationRequest(found);
            }
          }
        }

        const row = await this.repo.requestExternalVerification(tx, {
          applicationId: input.applicationId,
          subjectMemberId: input.subjectMemberId ?? null,
          requestRef: input.requestRef,
          providerType: input.providerType,
          authorisationBasis: input.authorisationBasis,
          simulateUnavailable: input.simulateUnavailable,
          simulateDiscrepancy: input.simulateDiscrepancy,
          requestedBy: principal.subject,
          correlationId: corrId,
          isSynthetic: input.isSynthetic,
        });

        const latestResult = row.results[0];
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.verification.request',
          objectType: 'VerificationRequest',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            requestRef: row.requestRef,
            providerType: row.providerType,
            isSimulatedAdapter: row.isSimulatedAdapter,
            status: row.status,
            outcome: latestResult?.outcome ?? null,
            providerAvailable: latestResult?.providerAvailable ?? null,
            autoRejectionProhibited: true,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.verification_completed',
          payload: {
            verificationRequestId: row.id,
            applicationId: row.applicationId,
            providerType: row.providerType,
            status: row.status,
            outcome: latestResult?.outcome ?? null,
            autoRejectionProhibited: true,
          },
          correlationId: corrId,
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: row.id });
        }
        return mapVerificationRequest(row);
      });

      const latest = saved.results[0];
      recordIndigentOperation({
        operation: 'request_external_verification',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      if (latest) {
        recordIndigentAssessment({
          outcome: saved.status,
          providerType: saved.providerType,
          verificationOutcome: latest.outcome,
        });
      }
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'request_external_verification',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async scheduleFieldVerification(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ScheduleFieldVerificationInput,
    correlationId?: string,
  ): Promise<IndigentFieldVerificationType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Scheduling field verifications is not permitted.');
    }
    const corrId = correlationId ?? `ind-fvsch-${randomUUID()}`;
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.scheduleFieldVerification(tx, {
          applicationId: input.applicationId,
          visitRef: input.visitRef,
          assignedOfficer: input.assignedOfficer,
          scheduledDate: input.scheduledDate,
          wardCode: input.wardCode ?? null,
          fieldNotes: input.fieldNotes ?? null,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.field_verification.schedule',
          objectType: 'FieldVerification',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            visitRef: row.visitRef,
            wardCode: row.wardCode,
            scheduledDate: row.scheduledDate.toISOString().slice(0, 10),
            status: row.status,
          },
        });
        return mapFieldVerification(row);
      });

      recordIndigentOperation({
        operation: 'schedule_field_verification',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return saved;
    } catch (err) {
      recordIndigentOperation({
        operation: 'schedule_field_verification',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      throw err;
    }
  }

  async completeFieldVerification(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CompleteFieldVerificationInput,
    correlationId?: string,
  ): Promise<IndigentFieldVerificationType> {
    if (!ability.can('verify', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Completing field verifications requires indigent:verify.');
    }
    const corrId = correlationId ?? `ind-fvcmp-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.completeFieldVerification(tx, {
          fieldVerificationId: input.fieldVerificationId,
          expectedVersion: input.expectedVersion,
          status: input.status,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          residencyConfirmed: input.residencyConfirmed ?? null,
          dwellingConfirmed: input.dwellingConfirmed ?? null,
          householdCompositionConfirmed: input.householdCompositionConfirmed ?? null,
          evidenceDocumentIds: input.evidenceDocumentIds,
          fieldNotes: input.fieldNotes ?? null,
          completedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.field_verification.complete',
          objectType: 'FieldVerification',
          objectId: row.id,
          correlationId: corrId,
          diff: {
            visitRef: row.visitRef,
            status: row.status,
            residencyConfirmed: row.residencyConfirmed,
            dwellingConfirmed: row.dwellingConfirmed,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.field_verification_completed',
          payload: {
            fieldVerificationId: row.id,
            applicationId: row.applicationId,
            visitRef: row.visitRef,
            status: row.status,
            residencyConfirmed: row.residencyConfirmed,
          },
          correlationId: corrId,
        });
        return mapFieldVerification(row);
      });

      recordIndigentOperation({
        operation: 'complete_field_verification',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return updated;
    } catch (err) {
      recordIndigentOperation({
        operation: 'complete_field_verification',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof IndigentEntityNotFoundError) throw m360Error(M360ErrorCode.NotFound, err.message);
      if (err instanceof IndigentInvalidStateError) throw m360Error(M360ErrorCode.BadUserInput, err.message);
      if (err instanceof IndigentConcurrencyError) throw m360Error(M360ErrorCode.Conflict, err.message);
      throw err;
    }
  }

  async importSyntheticSprint8(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticIndigentSprint8Input,
    correlationId?: string,
  ): Promise<IndigentSprint8SyntheticImportResultType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Importing synthetic indigent assessment datasets requires indigent:manage.',
      );
    }
    if (this.config.environment === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data cannot be imported into production or non-demo tenant databases (AGENTS.md C7).',
      );
    }

    const corrId = correlationId ?? `ind-syn8-${randomUUID()}`;
    const start = Date.now();
    try {
      const dataset = generateSyntheticIndigentSprint8Dataset(input.metroCode ?? tenant.demarcationCode);
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticIndigentSprint8(tx, dataset, principal.subject);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.sprint8_synthetic.import',
          objectType: 'EligibilityAssessment',
          objectId: tenant.tenantId,
          correlationId: corrId,
          diff: { ...res },
        });
        return res;
      });

      recordIndigentOperation({
        operation: 'import_synthetic_sprint8',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return { ...summary, isSynthetic: true };
    } catch (err) {
      recordIndigentOperation({
        operation: 'import_synthetic_sprint8',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }
}
