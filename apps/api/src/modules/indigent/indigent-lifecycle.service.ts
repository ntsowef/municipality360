import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
  IndigentLifecycleRepository,
  IndigentLifecycleSodError,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  type AppealDecision,
  type AppealWithRelations,
  type BeneficiaryWithRelations,
  type IndigentRegistrationWithRelations,
  type ReassessmentWithRelations,
  type RenewalApplicationWithRelations,
} from '@m360/database';
import {
  evaluateRegistrationExpiryStatus,
  generateSyntheticIndigentSprint9Dataset,
  maskIdentityDisplay,
  maskPersonalName,
} from '@m360/indigent-engine';
import type { AppAbility } from '@m360/permissions';
import { recordIndigentLifecycle, recordIndigentOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CreateIndigentReassessmentInput,
  DecideIndigentAppealInput,
  DecideIndigentApplicationInput,
  DecideIndigentRenewalInput,
  ImportSyntheticIndigentSprint9Input,
  IndigentAppealDecisionRecordType,
  IndigentAppealRecordType,
  IndigentAppealsArgs,
  IndigentApplicationDecisionResultType,
  IndigentBeneficiariesArgs,
  IndigentBeneficiaryType,
  IndigentLifecycleSummaryType,
  IndigentReassessmentType,
  IndigentReassessmentsArgs,
  IndigentRegistrationRecordType,
  IndigentRegistrationsArgs,
  IndigentRenewalApplicationType,
  IndigentRenewalsArgs,
  IndigentSprint9SyntheticImportResultType,
  LodgeIndigentAppealInput,
  SubmitIndigentRenewalInput,
  UpdateIndigentRegistrationStatusInput,
  VerifyIndigentReassessmentInput,
} from './indigent-lifecycle.types.js';

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function asOptionalDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  return null;
}

function mapBeneficiary(row: BeneficiaryWithRelations, unmasked: boolean): IndigentBeneficiaryType {
  return {
    id: row.id,
    beneficiaryRef: row.beneficiaryRef,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    householdMemberId: row.householdMemberId,
    primaryNameDisplay: unmasked ? row.primaryNameDisplay : maskPersonalName(row.primaryNameDisplay),
    isMasked: !unmasked,
    idType: row.idType,
    idDisplayMasked: maskIdentityDisplay(row.idType, row.idLastFour),
    accountAssociationMode: row.accountAssociationMode,
    hasMunicipalAccount: row.hasMunicipalAccount,
    municipalAccountRef: row.municipalAccountRef,
    wardCode: row.wardCode,
    status: row.status,
    registrationCount: row.registrations.length,
    registeredBy: row.registeredBy,
    registeredAt: row.registeredAt,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapRegistration(row: IndigentRegistrationWithRelations): IndigentRegistrationRecordType {
  const effectiveFrom = toIsoDate(row.effectiveFrom);
  const effectiveTo = toIsoDate(row.effectiveTo);
  const renewalDueDate = toIsoDate(row.renewalDueDate);
  const expiryEval = evaluateRegistrationExpiryStatus({
    currentStatus: row.status,
    effectiveTo,
    renewalDueDate,
    asOfDate: toIsoDate(new Date()),
  });

  return {
    id: row.id,
    registrationRef: row.registrationRef,
    beneficiaryId: row.beneficiaryId,
    beneficiaryRef: row.beneficiary.beneficiaryRef,
    beneficiaryNameMasked: maskPersonalName(row.beneficiary.primaryNameDisplay),
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    wardCode: row.household.wardCode,
    hasMunicipalAccount: row.beneficiary.hasMunicipalAccount,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    policySnapshotSha256: row.policySnapshotSha256,
    eligibilityAssessmentId: row.eligibilityAssessmentId,
    status: row.status,
    derivedExpiryStatus: expiryEval.derivedStatus,
    daysUntilExpiry: expiryEval.daysUntilExpiry,
    isRenewalDue: expiryEval.isRenewalDue,
    effectiveFrom,
    effectiveTo,
    renewalDueDate,
    submittedBy: row.submittedBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    approvalNote: row.approvalNote,
    decisionSnapshotSha256: row.decisionSnapshotSha256,
    suspensionReason: row.suspensionReason,
    suspendedBy: row.suspendedBy,
    suspendedAt: row.suspendedAt,
    deregistrationReason: row.deregistrationReason,
    deregisteredBy: row.deregisteredBy,
    deregisteredAt: row.deregisteredAt,
    essentialServicesProtected: row.essentialServicesProtected,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapRenewal(row: RenewalApplicationWithRelations): IndigentRenewalApplicationType {
  return {
    id: row.id,
    renewalRef: row.renewalRef,
    registrationId: row.registrationId,
    registrationRef: row.registration.registrationRef,
    beneficiaryId: row.beneficiaryId,
    beneficiaryRef: row.beneficiary.beneficiaryRef,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    channel: row.channel,
    declaredGrossMonthlyIncomeZar: row.declaredGrossMonthlyIncomeZar
      ? row.declaredGrossMonthlyIncomeZar.toFixed(2)
      : null,
    hasHouseholdChanges: row.hasHouseholdChanges,
    changeSummary: row.changeSummary,
    supportingDocumentIds: stringArray(row.supportingDocumentIds),
    alternativeEvidenceUsed: row.alternativeEvidenceUsed,
    status: row.status,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    decisionReason: row.decisionReason,
    newEffectiveFrom: row.newEffectiveFrom ? toIsoDate(row.newEffectiveFrom) : null,
    newEffectiveTo: row.newEffectiveTo ? toIsoDate(row.newEffectiveTo) : null,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapReassessment(row: ReassessmentWithRelations): IndigentReassessmentType {
  return {
    id: row.id,
    reassessmentRef: row.reassessmentRef,
    registrationId: row.registrationId,
    registrationRef: row.registration.registrationRef,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    triggerType: row.triggerType,
    triggerReason: row.triggerReason,
    reassessedMonthlyIncomeZar: row.reassessedMonthlyIncomeZar
      ? row.reassessedMonthlyIncomeZar.toFixed(2)
      : null,
    policyIncomeThresholdZar: row.policyIncomeThresholdZar.toFixed(2),
    hasMissingIncomeData: row.hasMissingIncomeData,
    recommendedAction: row.recommendedAction,
    requiresAuthorisedReview: row.requiresAuthorisedReview,
    status: row.status,
    initiatedBy: row.initiatedBy,
    initiatedAt: row.initiatedAt,
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt,
    verificationNote: row.verificationNote,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

function mapAppealDecision(row: AppealDecision): IndigentAppealDecisionRecordType {
  return {
    id: row.id,
    decisionRef: row.decisionRef,
    appealId: row.appealId,
    decisionRound: row.decisionRound,
    outcome: row.outcome,
    decisionRationale: row.decisionRationale,
    policyVersionSnapshotSha256: row.policyVersionSnapshotSha256,
    decisionSnapshotSha256: row.decisionSnapshotSha256,
    originalDecisionBy: row.originalDecisionBy,
    lodgedBy: row.lodgedBy,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    resultingRegistrationId: row.resultingRegistrationId,
    isSynthetic: row.isSynthetic,
  };
}

function mapAppeal(row: AppealWithRelations): IndigentAppealRecordType {
  return {
    id: row.id,
    appealRef: row.appealRef,
    applicationId: row.applicationId,
    applicationRef: row.application.applicationRef,
    registrationId: row.registrationId,
    registrationRef: row.registration?.registrationRef ?? null,
    householdId: row.householdId,
    householdRef: row.household.householdRef,
    policyVersionId: row.policyVersionId,
    policyCode: row.policyVersion.policy.code,
    policyVersionNumber: row.policyVersion.versionNumber,
    appealGrounds: row.appealGrounds,
    supportingDocumentIds: stringArray(row.supportingDocumentIds),
    declineDecisionRef: row.declineDecisionRef,
    originalDecisionBy: row.originalDecisionBy,
    appealWindowDeadline: toIsoDate(row.appealWindowDeadline),
    isWithinWindow: row.isWithinWindow,
    lateSubmissionJustification: row.lateSubmissionJustification,
    status: row.status,
    lodgedBy: row.lodgedBy,
    lodgedAt: row.lodgedAt,
    decisions: row.decisions.map(mapAppealDecision),
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

/**
 * Application service for Phase 4C — Sprint 9 M360 Indigent Management:
 * Beneficiary Registration, Authorised Application Decisions (SoD), Renewals,
 * Reassessments, and Independent Appeals (dual SoD).
 */
@Injectable()
export class IndigentLifecycleService {
  private readonly repo = new IndigentLifecycleRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();
  private readonly outboxRepo = new OutboxRepository();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  private rethrowDomainError(err: unknown): never {
    if (err instanceof IndigentEntityNotFoundError) {
      throw m360Error(M360ErrorCode.NotFound, err.message);
    }
    if (err instanceof IndigentLifecycleSodError) {
      throw m360Error(M360ErrorCode.Forbidden, err.message);
    }
    if (err instanceof IndigentConcurrencyError) {
      throw m360Error(M360ErrorCode.Conflict, err.message);
    }
    if (err instanceof IndigentInvalidStateError) {
      throw m360Error(M360ErrorCode.BadUserInput, err.message);
    }
    throw err;
  }

  private async logSodSecurityEvent(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    eventType: string,
    resource: string,
    correlationId: string,
  ): Promise<void> {
    await this.securityEvents.recordBestEffort(tenant, {
      severity: SecurityEventSeverity.warning,
      category: SecurityEventCategory.authorisation,
      eventType,
      actor: principal.subject,
      outcome: SecurityEventOutcome.denied,
      resource,
      correlationId,
    });
  }

  async getLifecycleSummary(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
  ): Promise<IndigentLifecycleSummaryType> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent lifecycle summaries.');
    }
    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, (tx) => this.repo.getLifecycleSummary(tx));
      recordIndigentOperation({
        operation: 'lifecycle_summary',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordIndigentOperation({
        operation: 'lifecycle_summary',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listBeneficiaries(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: IndigentBeneficiariesArgs,
    correlationId?: string,
  ): Promise<Connection<IndigentBeneficiaryType>> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent beneficiaries.');
    }
    const corrId = correlationId ?? `ind-ben-${randomUUID()}`;
    const wantUnmasked = args.includeUnmasked;
    if (wantUnmasked && !ability.can('unmask', 'Household')) {
      await this.securityEvents.recordBestEffort(tenant, {
        severity: SecurityEventSeverity.warning,
        category: SecurityEventCategory.pii_access,
        eventType: 'indigent.pii_unmask_denied',
        actor: principal.subject,
        outcome: SecurityEventOutcome.denied,
        resource: 'Beneficiary:list',
        correlationId: corrId,
      });
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Unmasking beneficiary personal names requires the indigent:unmask permission.',
      );
    }

    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const page = await this.repo.listBeneficiaries(tx, {
          first: args.first,
          ...(afterId ? { afterId } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.wardCode ? { wardCode: args.wardCode } : {}),
          ...(args.hasMunicipalAccount !== undefined && args.hasMunicipalAccount !== null
            ? { hasMunicipalAccount: args.hasMunicipalAccount }
            : {}),
          ...(args.search ? { search: args.search } : {}),
        });
        if (wantUnmasked) {
          await this.auditRepo.append(tx, {
            actor: principal.subject,
            action: 'indigent.pii_unmask',
            objectType: 'Beneficiary',
            objectId: tenant.tenantId,
            correlationId: corrId,
            diff: { operation: 'indigentBeneficiaries', count: page.items.length },
          });
        }
        return page;
      });

      if (wantUnmasked) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.info,
          category: SecurityEventCategory.pii_access,
          eventType: 'indigent.pii_unmask',
          actor: principal.subject,
          outcome: SecurityEventOutcome.allowed,
          resource: 'Beneficiary:list',
          correlationId: corrId,
        });
      }

      const edges = result.items.map((row) => ({
        cursor: encodeCursor(row.id),
        node: mapBeneficiary(row, wantUnmasked),
      }));
      recordIndigentOperation({
        operation: 'list_beneficiaries',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges.at(-1)?.cursor ?? null,
        },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_beneficiaries',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listRegistrations(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentRegistrationsArgs,
  ): Promise<Connection<IndigentRegistrationRecordType>> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent registrations.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const start = Date.now();
    try {
      const page = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listRegistrations(tx, {
          first: args.first,
          ...(afterId ? { afterId } : {}),
          ...(args.status ? { status: args.status } : {}),
          ...(args.householdId ? { householdId: args.householdId } : {}),
          ...(args.beneficiaryId ? { beneficiaryId: args.beneficiaryId } : {}),
          ...(args.search ? { search: args.search } : {}),
        }),
      );
      const edges = page.items.map((row) => ({
        cursor: encodeCursor(row.id),
        node: mapRegistration(row),
      }));
      recordIndigentOperation({
        operation: 'list_registrations',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: page.hasNextPage,
          endCursor: edges.at(-1)?.cursor ?? null,
        },
      };
    } catch (err) {
      recordIndigentOperation({
        operation: 'list_registrations',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async listRenewals(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentRenewalsArgs,
  ): Promise<IndigentRenewalApplicationType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent renewals.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listRenewalApplications(tx, {
        ...(args.registrationId ? { registrationId: args.registrationId } : {}),
        ...(args.status ? { status: args.status } : {}),
      }),
    );
    return rows.map(mapRenewal);
  }

  async listReassessments(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentReassessmentsArgs,
  ): Promise<IndigentReassessmentType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent reassessments.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listReassessments(tx, {
        ...(args.registrationId ? { registrationId: args.registrationId } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(args.triggerType ? { triggerType: args.triggerType } : {}),
      }),
    );
    return rows.map(mapReassessment);
  }

  async listAppeals(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndigentAppealsArgs,
  ): Promise<IndigentAppealRecordType[]> {
    if (!ability.can('read', 'IndigentApplication')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Caller may not view indigent appeals.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listAppeals(tx, {
        ...(args.applicationId ? { applicationId: args.applicationId } : {}),
        ...(args.status ? { status: args.status } : {}),
      }),
    );
    return rows.map(mapAppeal);
  }

  async decideApplication(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DecideIndigentApplicationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentApplicationDecisionResultType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Authorising an indigent application decision requires the indigent:approve permission.',
      );
    }
    const corrId = correlationId ?? `ind-dec-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationId: input.applicationId,
      outcome: input.outcome,
      declineReasonCode: input.declineReasonCode ?? null,
      decisionNote: input.decisionNote.trim(),
      effectiveFrom: input.effectiveFrom ?? null,
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('decideIndigentApplication', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with different decision parameters.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const regObj =
              cached['registration'] && typeof cached['registration'] === 'object'
                ? (cached['registration'] as Record<string, unknown>)
                : null;
            return {
              applicationId: String(cached['applicationId']),
              applicationRef: String(cached['applicationRef']),
              applicationStatus: cached[
                'applicationStatus'
              ] as IndigentApplicationDecisionResultType['applicationStatus'],
              decisionBy: typeof cached['decisionBy'] === 'string' ? cached['decisionBy'] : null,
              decisionAt: asOptionalDate(cached['decisionAt']),
              declineReasonCode:
                typeof cached['declineReasonCode'] === 'string' ? cached['declineReasonCode'] : null,
              decisionNote: typeof cached['decisionNote'] === 'string' ? cached['decisionNote'] : null,
              decisionSnapshotSha256:
                typeof cached['decisionSnapshotSha256'] === 'string'
                  ? cached['decisionSnapshotSha256']
                  : null,
              beneficiaryId: typeof cached['beneficiaryId'] === 'string' ? cached['beneficiaryId'] : null,
              beneficiaryRef: typeof cached['beneficiaryRef'] === 'string' ? cached['beneficiaryRef'] : null,
              registration: regObj
                ? ({
                    ...regObj,
                    approvedAt: asOptionalDate(regObj['approvedAt']) ?? new Date(),
                    suspendedAt: asOptionalDate(regObj['suspendedAt']),
                    deregisteredAt: asOptionalDate(regObj['deregisteredAt']),
                  } as unknown as IndigentRegistrationRecordType)
                : null,
            };
          }
        }

        const decided = await this.repo.decideApplication(tx, {
          applicationId: input.applicationId,
          outcome: input.outcome,
          declineReasonCode: input.declineReasonCode ?? null,
          decisionNote: input.decisionNote,
          ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
          eligibilityAssessmentId: input.eligibilityAssessmentId ?? null,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
          decidedBy: principal.subject,
        });

        const dto: IndigentApplicationDecisionResultType = {
          applicationId: decided.application.id,
          applicationRef: decided.application.applicationRef,
          applicationStatus: decided.application.status,
          decisionBy: decided.application.decisionBy,
          decisionAt: decided.application.decisionAt,
          declineReasonCode: decided.application.declineReasonCode,
          decisionNote: decided.application.decisionNote,
          decisionSnapshotSha256: decided.application.decisionSnapshotSha256,
          beneficiaryId: decided.beneficiary?.id ?? null,
          beneficiaryRef: decided.beneficiary?.beneficiaryRef ?? null,
          registration: decided.registration ? mapRegistration(decided.registration) : null,
        };

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.application.decided',
          objectType: 'IndigentApplication',
          objectId: decided.application.id,
          correlationId: corrId,
          diff: {
            applicationRef: decided.application.applicationRef,
            outcome: input.outcome,
            declineReasonCode: decided.application.declineReasonCode,
            registrationRef: decided.registration?.registrationRef ?? null,
            decisionSnapshotSha256: decided.application.decisionSnapshotSha256,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.application_decided',
          correlationId: corrId,
          payload: {
            applicationId: decided.application.id,
            applicationRef: decided.application.applicationRef,
            outcome: input.outcome,
            registrationId: decided.registration?.id ?? null,
            essentialServicesProtected: true,
          },
        });

        if (decided.registration) {
          await this.outboxRepo.publish(tx, {
            topic: 'indigent.beneficiary_registered',
            correlationId: corrId,
            payload: {
              registrationId: decided.registration.id,
              registrationRef: decided.registration.registrationRef,
              beneficiaryId: decided.registration.beneficiaryId,
              effectiveFrom: toIsoDate(decided.registration.effectiveFrom),
              effectiveTo: toIsoDate(decided.registration.effectiveTo),
            },
          });
        }

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
        }

        return dto;
      });

      recordIndigentOperation({
        operation: 'decide_application',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentLifecycle({ event: 'application_decision', outcome: input.outcome });
      return result;
    } catch (err) {
      if (err instanceof IndigentLifecycleSodError) {
        await this.logSodSecurityEvent(
          tenant,
          principal,
          'indigent.application.decision_sod_violation',
          `IndigentApplication:${input.applicationId}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'decide_application',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async updateRegistrationStatus(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateIndigentRegistrationStatusInput,
    correlationId?: string,
  ): Promise<IndigentRegistrationRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Updating indigent registration status requires the indigent:approve permission.',
      );
    }
    const corrId = correlationId ?? `ind-reg-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const reg = await this.repo.updateRegistrationStatus(tx, {
          registrationId: input.registrationId,
          targetStatus: input.targetStatus as
            'active' | 'suspended' | 'deregistered' | 'reinstated_on_appeal',
          reason: input.reason,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
          actor: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.registration.status_updated',
          objectType: 'IndigentRegistration',
          objectId: reg.id,
          correlationId: corrId,
          diff: {
            registrationRef: reg.registrationRef,
            status: reg.status,
            essentialServicesProtected: reg.essentialServicesProtected,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.registration_status_changed',
          correlationId: corrId,
          payload: {
            registrationId: reg.id,
            registrationRef: reg.registrationRef,
            status: reg.status,
            essentialServicesProtected: true,
          },
        });

        return reg;
      });

      recordIndigentOperation({
        operation: 'update_registration_status',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentLifecycle({ event: 'registration_status', outcome: updated.status });
      return mapRegistration(updated);
    } catch (err) {
      recordIndigentOperation({
        operation: 'update_registration_status',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async submitRenewal(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: SubmitIndigentRenewalInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentRenewalApplicationType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Submitting an indigent renewal requires indigent:manage or analyst role.',
      );
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records cannot be created in production or non-demo tenants (AGENTS.md C7).',
      );
    }
    const corrId = correlationId ?? `ind-ren-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      registrationId: input.registrationId,
      renewalRef: input.renewalRef.trim().toUpperCase(),
      channel: input.channel,
      declaredGrossMonthlyIncomeZar: input.declaredGrossMonthlyIncomeZar ?? null,
    };

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('submitIndigentRenewal', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with different renewal payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listRenewalApplications(tx, {
                registrationId: input.registrationId,
              });
              const found = all.find((r) => r.id === id);
              if (found) return mapRenewal(found);
            }
          }
        }

        const created = await this.repo.submitRenewalApplication(tx, {
          registrationId: input.registrationId,
          renewalRef: input.renewalRef,
          policyVersionId: input.policyVersionId ?? null,
          channel: input.channel,
          declaredGrossMonthlyIncomeZar: input.declaredGrossMonthlyIncomeZar ?? null,
          hasHouseholdChanges: input.hasHouseholdChanges,
          changeSummary: input.changeSummary ?? null,
          supportingDocumentIds: input.supportingDocumentIds,
          alternativeEvidenceUsed: input.alternativeEvidenceUsed,
          submittedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.renewal.submitted',
          objectType: 'RenewalApplication',
          objectId: created.id,
          correlationId: corrId,
          diff: {
            renewalRef: created.renewalRef,
            registrationRef: created.registration.registrationRef,
          },
        });

        const mapped = mapRenewal(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: created.id });
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'submit_renewal',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentOperation({
        operation: 'submit_renewal',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async decideRenewal(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DecideIndigentRenewalInput,
    correlationId?: string,
  ): Promise<IndigentRenewalApplicationType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Deciding an indigent renewal requires the indigent:approve permission.',
      );
    }
    const corrId = correlationId ?? `ind-rendec-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const decided = await this.repo.decideRenewalApplication(tx, {
          renewalApplicationId: input.renewalApplicationId,
          outcome: input.outcome as 'approved' | 'declined',
          decisionReason: input.decisionReason,
          ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
          decidedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.renewal.decided',
          objectType: 'RenewalApplication',
          objectId: decided.id,
          correlationId: corrId,
          diff: { renewalRef: decided.renewalRef, status: decided.status },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.renewal_decided',
          correlationId: corrId,
          payload: {
            renewalId: decided.id,
            renewalRef: decided.renewalRef,
            registrationId: decided.registrationId,
            status: decided.status,
          },
        });

        return decided;
      });

      recordIndigentOperation({
        operation: 'decide_renewal',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentLifecycle({ event: 'renewal_decision', outcome: updated.status });
      return mapRenewal(updated);
    } catch (err) {
      if (err instanceof IndigentLifecycleSodError) {
        await this.logSodSecurityEvent(
          tenant,
          principal,
          'indigent.renewal.decision_sod_violation',
          `RenewalApplication:${input.renewalApplicationId}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'decide_renewal',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async createReassessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndigentReassessmentInput,
    correlationId?: string,
  ): Promise<IndigentReassessmentType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Creating an indigent reassessment requires indigent:manage or analyst role.',
      );
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records cannot be created in production or non-demo tenants (AGENTS.md C7).',
      );
    }
    const corrId = correlationId ?? `ind-reass-${randomUUID()}`;
    const start = Date.now();
    try {
      const created = await this.tenancy.runInTenant(tenant, async (tx) => {
        const rec = await this.repo.createReassessment(tx, {
          registrationId: input.registrationId,
          reassessmentRef: input.reassessmentRef,
          policyVersionId: input.policyVersionId ?? null,
          triggerType: input.triggerType,
          triggerReason: input.triggerReason,
          reassessedMonthlyIncomeZar: input.reassessedMonthlyIncomeZar ?? null,
          initiatedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.reassessment.created',
          objectType: 'Reassessment',
          objectId: rec.id,
          correlationId: corrId,
          diff: {
            reassessmentRef: rec.reassessmentRef,
            triggerType: rec.triggerType,
            hasMissingIncomeData: rec.hasMissingIncomeData,
            recommendedAction: rec.recommendedAction,
          },
        });

        return rec;
      });

      recordIndigentOperation({
        operation: 'create_reassessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapReassessment(created);
    } catch (err) {
      recordIndigentOperation({
        operation: 'create_reassessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async verifyReassessment(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: VerifyIndigentReassessmentInput,
    correlationId?: string,
  ): Promise<IndigentReassessmentType> {
    if (!ability.can('verify', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Independently verifying a reassessment requires the indigent:verify permission.',
      );
    }
    const corrId = correlationId ?? `ind-reassver-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const rec = await this.repo.verifyReassessment(tx, {
          reassessmentId: input.reassessmentId,
          outcomeStatus: input.outcomeStatus as
            'completed_retained' | 'completed_revised' | 'completed_deregistration_recommended',
          verificationNote: input.verificationNote,
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
          verifiedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.reassessment.verified',
          objectType: 'Reassessment',
          objectId: rec.id,
          correlationId: corrId,
          diff: { reassessmentRef: rec.reassessmentRef, status: rec.status },
        });

        return rec;
      });

      recordIndigentOperation({
        operation: 'verify_reassessment',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentLifecycle({ event: 'reassessment_verification', outcome: updated.status });
      return mapReassessment(updated);
    } catch (err) {
      if (err instanceof IndigentLifecycleSodError) {
        await this.logSodSecurityEvent(
          tenant,
          principal,
          'indigent.reassessment.sod_violation',
          `Reassessment:${input.reassessmentId}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'verify_reassessment',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async lodgeAppeal(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: LodgeIndigentAppealInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<IndigentAppealRecordType> {
    if (!ability.can('create', 'IndigentApplication')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Lodging an indigent appeal requires indigent:manage or analyst role.',
      );
    }
    if (input.isSynthetic && (this.config.environment === 'production' || !tenant.isDemo)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic records cannot be created in production or non-demo tenants (AGENTS.md C7).',
      );
    }
    const corrId = correlationId ?? `ind-apl-${randomUUID()}`;
    const start = Date.now();
    const plainPayload = {
      applicationId: input.applicationId,
      registrationId: input.registrationId ?? null,
      appealRef: input.appealRef.trim().toUpperCase(),
      appealGrounds: input.appealGrounds.trim(),
    };

    try {
      const dto = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('lodgeIndigentAppeal', plainPayload);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with different appeal payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as Record<string, unknown>;
            const id = typeof cached['id'] === 'string' ? cached['id'] : null;
            if (id) {
              const all = await this.repo.listAppeals(tx, { applicationId: input.applicationId });
              const found = all.find((a) => a.id === id);
              if (found) return mapAppeal(found);
            }
          }
        }

        const created = await this.repo.lodgeAppeal(tx, {
          applicationId: input.applicationId,
          registrationId: input.registrationId ?? null,
          appealRef: input.appealRef,
          appealGrounds: input.appealGrounds,
          supportingDocumentIds: input.supportingDocumentIds,
          lateSubmissionJustification: input.lateSubmissionJustification ?? null,
          lodgedBy: principal.subject,
          isSynthetic: input.isSynthetic,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.appeal.lodged',
          objectType: 'Appeal',
          objectId: created.id,
          correlationId: corrId,
          diff: {
            appealRef: created.appealRef,
            applicationRef: created.application.applicationRef,
            isWithinWindow: created.isWithinWindow,
          },
        });

        const mapped = mapAppeal(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: created.id });
        }
        return mapped;
      });

      recordIndigentOperation({
        operation: 'lodge_appeal',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return dto;
    } catch (err) {
      recordIndigentOperation({
        operation: 'lodge_appeal',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async decideAppeal(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DecideIndigentAppealInput,
    correlationId?: string,
  ): Promise<IndigentAppealRecordType> {
    if (!ability.can('approve', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Deciding an indigent appeal requires an independent officer with indigent:approve.',
      );
    }
    const corrId = correlationId ?? `ind-apldec-${randomUUID()}`;
    const start = Date.now();
    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.decideAppeal(tx, {
          appealId: input.appealId,
          decisionRef: input.decisionRef,
          outcome: input.outcome,
          decisionRationale: input.decisionRationale,
          ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
          ...(input.expectedVersion !== undefined && input.expectedVersion !== null
            ? { expectedVersion: input.expectedVersion }
            : {}),
          decidedBy: principal.subject,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.appeal.decided',
          objectType: 'AppealDecision',
          objectId: res.decision.id,
          correlationId: corrId,
          diff: {
            appealRef: res.appeal.appealRef,
            decisionRef: res.decision.decisionRef,
            decisionRound: res.decision.decisionRound,
            outcome: res.decision.outcome,
            resultingRegistrationId: res.decision.resultingRegistrationId,
            decisionSnapshotSha256: res.decision.decisionSnapshotSha256,
          },
        });

        await this.outboxRepo.publish(tx, {
          topic: 'indigent.appeal_decided',
          correlationId: corrId,
          payload: {
            appealId: res.appeal.id,
            appealRef: res.appeal.appealRef,
            outcome: res.decision.outcome,
            resultingRegistrationId: res.decision.resultingRegistrationId,
          },
        });

        return res.appeal;
      });

      recordIndigentOperation({
        operation: 'decide_appeal',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      recordIndigentLifecycle({ event: 'appeal_decision', outcome: input.outcome });
      return mapAppeal(updated);
    } catch (err) {
      if (err instanceof IndigentLifecycleSodError) {
        await this.logSodSecurityEvent(
          tenant,
          principal,
          'indigent.appeal.decision_sod_violation',
          `Appeal:${input.appealId}`,
          corrId,
        );
      }
      recordIndigentOperation({
        operation: 'decide_appeal',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.rethrowDomainError(err);
    }
  }

  async importSyntheticSprint9(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticIndigentSprint9Input,
    correlationId?: string,
  ): Promise<IndigentSprint9SyntheticImportResultType> {
    if (!ability.can('manage', 'IndigentPolicy')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Importing synthetic Sprint 9 indigent data requires indigent:manage.',
      );
    }
    if (this.config.environment === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic demonstration data cannot be imported into production or non-demo tenants (AGENTS.md C7).',
      );
    }
    const corrId = correlationId ?? `ind-s9imp-${randomUUID()}`;
    const start = Date.now();
    try {
      const dataset = generateSyntheticIndigentSprint9Dataset(input.metroCode);
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticIndigentSprint9(tx, dataset);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'indigent.synthetic_sprint9.imported',
          objectType: 'IndigentRegistration',
          objectId: tenant.tenantId,
          correlationId: corrId,
          diff: { ...res },
        });
        return res;
      });

      recordIndigentOperation({
        operation: 'import_synthetic_sprint9',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (err) {
      recordIndigentOperation({
        operation: 'import_synthetic_sprint9',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      if (err instanceof Error && err.message.includes('Unsupported SA metro code')) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      this.rethrowDomainError(err);
    }
  }
}
