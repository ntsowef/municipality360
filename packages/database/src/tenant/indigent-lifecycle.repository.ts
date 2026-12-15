import {
  computeRegistrationValidityWindow,
  evaluateReassessment,
  evaluateRegistrationExpiryStatus,
  validateActorIndependence,
  validateAppealDecisionSod,
  validateAppealLodgement,
  validateApplicationDecision,
  validateRegistrationStatusTransition,
  type ApplicationDecisionOutcomeCode,
  type DeclineReasonCode,
  type SyntheticIndigentSprint9Dataset,
} from '@m360/indigent-engine';

import {
  Prisma,
  type Appeal,
  type AppealDecision,
  type AppealDecisionOutcome,
  type AppealStatus,
  type ApplicationChannel,
  type Beneficiary,
  type BeneficiaryStatus,
  type Household,
  type HouseholdMember,
  type IndigentApplication,
  type IndigentPolicy,
  type IndigentPolicyVersion,
  type IndigentRegistration,
  type IndigentRegistrationStatus,
  type Reassessment,
  type ReassessmentStatus,
  type ReassessmentTriggerType,
  type RenewalApplication,
  type RenewalApplicationStatus,
} from '../generated/tenant-prisma/client.js';
import {
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
} from './indigent-foundation.repository.js';
import type { TenantTx } from './tenant-context.js';

export class IndigentLifecycleSodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentLifecycleSodError';
  }
}

export type BeneficiaryWithRelations = Beneficiary & {
  household: Household;
  householdMember: HouseholdMember | null;
  registrations: IndigentRegistration[];
};

export type IndigentRegistrationWithRelations = IndigentRegistration & {
  beneficiary: Beneficiary;
  household: Household;
  application: IndigentApplication;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export type RenewalApplicationWithRelations = RenewalApplication & {
  registration: IndigentRegistration;
  beneficiary: Beneficiary;
  household: Household;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export type ReassessmentWithRelations = Reassessment & {
  registration: IndigentRegistration;
  household: Household;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export type AppealWithRelations = Appeal & {
  application: IndigentApplication;
  registration: IndigentRegistration | null;
  household: Household;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
  decisions: AppealDecision[];
};

export interface IndigentLifecycleSummary {
  totalBeneficiaries: number;
  activeBeneficiaries: number;
  accountlessBeneficiaries: number;
  totalRegistrations: number;
  activeRegistrations: number;
  renewalDueRegistrations: number;
  expiredRegistrations: number;
  suspendedRegistrations: number;
  deregisteredRegistrations: number;
  reinstatedOnAppealRegistrations: number;
  totalRenewalApplications: number;
  pendingRenewalApplications: number;
  totalReassessments: number;
  openReassessments: number;
  totalAppeals: number;
  openAppeals: number;
  overturnedAppeals: number;
  remittedAppeals: number;
  hasSyntheticData: boolean;
}

export interface DecideApplicationRepoInput {
  applicationId: string;
  outcome: ApplicationDecisionOutcomeCode;
  declineReasonCode?: DeclineReasonCode | null;
  decisionNote: string;
  effectiveFrom?: string;
  eligibilityAssessmentId?: string | null;
  expectedVersion?: number;
  decidedBy: string;
  beneficiaryRefOverride?: string;
  registrationRefOverride?: string;
}

export interface DecideApplicationRepoResult {
  application: IndigentApplication;
  beneficiary: Beneficiary | null;
  registration: IndigentRegistrationWithRelations | null;
}

export interface UpdateRegistrationStatusRepoInput {
  registrationId: string;
  targetStatus: 'active' | 'suspended' | 'deregistered' | 'reinstated_on_appeal';
  reason: string;
  expectedVersion?: number;
  actor: string;
}

export interface SubmitRenewalRepoInput {
  registrationId: string;
  renewalRef: string;
  policyVersionId?: string | null;
  channel: ApplicationChannel;
  declaredGrossMonthlyIncomeZar?: string | null;
  hasHouseholdChanges?: boolean;
  changeSummary?: string | null;
  supportingDocumentIds?: string[];
  alternativeEvidenceUsed?: boolean;
  submittedBy: string;
  isSynthetic?: boolean;
}

export interface DecideRenewalRepoInput {
  renewalApplicationId: string;
  outcome: 'approved' | 'declined';
  decisionReason: string;
  effectiveFrom?: string;
  expectedVersion?: number;
  decidedBy: string;
}

export interface CreateReassessmentRepoInput {
  registrationId: string;
  reassessmentRef: string;
  policyVersionId?: string | null;
  triggerType: ReassessmentTriggerType;
  triggerReason: string;
  reassessedMonthlyIncomeZar?: string | null;
  initiatedBy: string;
  isSynthetic?: boolean;
}

export interface VerifyReassessmentRepoInput {
  reassessmentId: string;
  outcomeStatus: 'completed_retained' | 'completed_revised' | 'completed_deregistration_recommended';
  verificationNote: string;
  expectedVersion?: number;
  verifiedBy: string;
}

export interface LodgeAppealRepoInput {
  applicationId: string;
  registrationId?: string | null;
  appealRef: string;
  appealGrounds: string;
  supportingDocumentIds?: string[];
  lateSubmissionJustification?: string | null;
  lodgedBy: string;
  lodgedDateIso?: string;
  isSynthetic?: boolean;
}

export interface DecideAppealRepoInput {
  appealId: string;
  decisionRef: string;
  outcome: AppealDecisionOutcome;
  decisionRationale: string;
  effectiveFrom?: string;
  expectedVersion?: number;
  decidedBy: string;
}

export interface DecideAppealRepoResult {
  appeal: AppealWithRelations;
  decision: AppealDecision;
  resultingRegistration: IndigentRegistrationWithRelations | null;
}

export interface SyntheticIndigentSprint9ImportSummary {
  metroCode: string;
  decisionsApplied: number;
  beneficiariesImported: number;
  registrationsImported: number;
  renewalsImported: number;
  reassessmentsImported: number;
  appealsImported: number;
  appealDecisionsImported: number;
  isSynthetic: true;
}

function toIsoDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function extractPolicySnapshotSha(snapshot: Prisma.JsonValue, fallbackSha: string): string {
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const raw = (snapshot as Record<string, unknown>)['policySnapshotSha256'];
    if (typeof raw === 'string' && raw.length === 64) {
      return raw;
    }
  }
  return fallbackSha;
}

function deriveBeneficiaryRef(householdRef: string): string {
  return householdRef.startsWith('HH-') ? `BEN-${householdRef.slice(3)}` : `BEN-${householdRef}`;
}

function deriveRegistrationRef(applicationRef: string): string {
  return applicationRef.startsWith('APP-') ? `REG-${applicationRef.slice(4)}` : `REG-${applicationRef}`;
}

/**
 * Tenant-scoped repository for Phase 4C — Sprint 9 M360 Indigent Management:
 * Beneficiary Registration, Authorised Application Decisions with DB SoD,
 * Renewals, Reassessments, and Independent Appeals.
 *
 * All methods require a `TenantTx` (inside `withTenant` with forced PostgreSQL RLS).
 */
export class IndigentLifecycleRepository {
  async getLifecycleSummary(tx: TenantTx): Promise<IndigentLifecycleSummary> {
    const todayIso = toIsoDateString(new Date());
    const beneficiaries = await tx.db.beneficiary.findMany({
      select: { status: true, hasMunicipalAccount: true, isSynthetic: true },
    });
    const registrations = await tx.db.indigentRegistration.findMany({
      select: { status: true, effectiveTo: true, renewalDueDate: true, isSynthetic: true },
    });
    const renewals = await tx.db.renewalApplication.findMany({
      select: { status: true, isSynthetic: true },
    });
    const reassessments = await tx.db.reassessment.findMany({
      select: { status: true, isSynthetic: true },
    });
    const appeals = await tx.db.appeal.findMany({
      select: { status: true, isSynthetic: true },
    });

    let activeRegistrations = 0;
    let renewalDueRegistrations = 0;
    let expiredRegistrations = 0;
    let suspendedRegistrations = 0;
    let deregisteredRegistrations = 0;
    let reinstatedOnAppealRegistrations = 0;

    for (const reg of registrations) {
      const evaluated = evaluateRegistrationExpiryStatus({
        currentStatus: reg.status,
        effectiveTo: toIsoDateString(reg.effectiveTo),
        renewalDueDate: toIsoDateString(reg.renewalDueDate),
        asOfDate: todayIso,
      });
      if (evaluated.derivedStatus === 'active') activeRegistrations += 1;
      else if (evaluated.derivedStatus === 'renewal_due') renewalDueRegistrations += 1;
      else if (evaluated.derivedStatus === 'expired') expiredRegistrations += 1;
      else if (evaluated.derivedStatus === 'suspended') suspendedRegistrations += 1;
      else if (evaluated.derivedStatus === 'deregistered') deregisteredRegistrations += 1;
      else {
        reinstatedOnAppealRegistrations += 1;
      }
    }

    const hasSyntheticData =
      beneficiaries.some((b) => b.isSynthetic) ||
      registrations.some((r) => r.isSynthetic) ||
      renewals.some((r) => r.isSynthetic) ||
      reassessments.some((r) => r.isSynthetic) ||
      appeals.some((a) => a.isSynthetic);

    return {
      totalBeneficiaries: beneficiaries.length,
      activeBeneficiaries: beneficiaries.filter((b) => b.status === 'active').length,
      accountlessBeneficiaries: beneficiaries.filter((b) => !b.hasMunicipalAccount).length,
      totalRegistrations: registrations.length,
      activeRegistrations,
      renewalDueRegistrations,
      expiredRegistrations,
      suspendedRegistrations,
      deregisteredRegistrations,
      reinstatedOnAppealRegistrations,
      totalRenewalApplications: renewals.length,
      pendingRenewalApplications: renewals.filter(
        (r) => r.status === 'draft' || r.status === 'submitted' || r.status === 'under_review',
      ).length,
      totalReassessments: reassessments.length,
      openReassessments: reassessments.filter((r) => r.status === 'open' || r.status === 'in_progress')
        .length,
      totalAppeals: appeals.length,
      openAppeals: appeals.filter(
        (a) => a.status === 'lodged' || a.status === 'under_review' || a.status === 'hearing_scheduled',
      ).length,
      overturnedAppeals: appeals.filter((a) => a.status === 'overturned').length,
      remittedAppeals: appeals.filter((a) => a.status === 'remitted_for_reassessment').length,
      hasSyntheticData,
    };
  }

  async listBeneficiaries(
    tx: TenantTx,
    filter?: {
      first?: number;
      afterId?: string;
      status?: BeneficiaryStatus;
      wardCode?: string;
      hasMunicipalAccount?: boolean;
      search?: string;
    },
  ): Promise<{ items: BeneficiaryWithRelations[]; hasNextPage: boolean }> {
    const take = Math.min(Math.max(filter?.first ?? 20, 1), 100);
    const where: Prisma.BeneficiaryWhereInput = {};
    if (filter?.status) where.status = filter.status;
    if (filter?.wardCode) where.wardCode = filter.wardCode;
    if (filter?.hasMunicipalAccount !== undefined) {
      where.hasMunicipalAccount = filter.hasMunicipalAccount;
    }
    if (filter?.search?.trim()) {
      const q = filter.search.trim();
      where.OR = [
        { beneficiaryRef: { contains: q, mode: 'insensitive' } },
        { wardCode: { contains: q, mode: 'insensitive' } },
        { municipalAccountRef: { contains: q, mode: 'insensitive' } },
        { household: { householdRef: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await tx.db.beneficiary.findMany({
      where,
      include: {
        household: true,
        householdMember: true,
        registrations: { orderBy: { effectiveFrom: 'desc' } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(filter?.afterId ? { cursor: { id: filter.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > take;
    return {
      items: hasNextPage ? rows.slice(0, take) : rows,
      hasNextPage,
    };
  }

  async listRegistrations(
    tx: TenantTx,
    filter?: {
      first?: number;
      afterId?: string;
      status?: IndigentRegistrationStatus;
      householdId?: string;
      beneficiaryId?: string;
      search?: string;
    },
  ): Promise<{ items: IndigentRegistrationWithRelations[]; hasNextPage: boolean }> {
    const take = Math.min(Math.max(filter?.first ?? 20, 1), 100);
    const where: Prisma.IndigentRegistrationWhereInput = {};
    if (filter?.status) where.status = filter.status;
    if (filter?.householdId) where.householdId = filter.householdId;
    if (filter?.beneficiaryId) where.beneficiaryId = filter.beneficiaryId;
    if (filter?.search?.trim()) {
      const q = filter.search.trim();
      where.OR = [
        { registrationRef: { contains: q, mode: 'insensitive' } },
        { beneficiary: { beneficiaryRef: { contains: q, mode: 'insensitive' } } },
        { household: { householdRef: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await tx.db.indigentRegistration.findMany({
      where,
      include: {
        beneficiary: true,
        household: true,
        application: true,
        policyVersion: { include: { policy: true } },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(filter?.afterId ? { cursor: { id: filter.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > take;
    return {
      items: hasNextPage ? rows.slice(0, take) : rows,
      hasNextPage,
    };
  }

  async listRenewalApplications(
    tx: TenantTx,
    filter?: {
      registrationId?: string;
      status?: RenewalApplicationStatus;
    },
  ): Promise<RenewalApplicationWithRelations[]> {
    const where: Prisma.RenewalApplicationWhereInput = {};
    if (filter?.registrationId) where.registrationId = filter.registrationId;
    if (filter?.status) where.status = filter.status;

    return tx.db.renewalApplication.findMany({
      where,
      include: {
        registration: true,
        beneficiary: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  async listReassessments(
    tx: TenantTx,
    filter?: {
      registrationId?: string;
      status?: ReassessmentStatus;
      triggerType?: ReassessmentTriggerType;
    },
  ): Promise<ReassessmentWithRelations[]> {
    const where: Prisma.ReassessmentWhereInput = {};
    if (filter?.registrationId) where.registrationId = filter.registrationId;
    if (filter?.status) where.status = filter.status;
    if (filter?.triggerType) where.triggerType = filter.triggerType;

    return tx.db.reassessment.findMany({
      where,
      include: {
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
      orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  async listAppeals(
    tx: TenantTx,
    filter?: {
      applicationId?: string;
      status?: AppealStatus;
    },
  ): Promise<AppealWithRelations[]> {
    const where: Prisma.AppealWhereInput = {};
    if (filter?.applicationId) where.applicationId = filter.applicationId;
    if (filter?.status) where.status = filter.status;

    return tx.db.appeal.findMany({
      where,
      include: {
        application: true,
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
        decisions: { orderBy: { decisionRound: 'asc' } },
      },
      orderBy: [{ lodgedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  async decideApplication(
    tx: TenantTx,
    input: DecideApplicationRepoInput,
  ): Promise<DecideApplicationRepoResult> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { id: input.applicationId },
      include: {
        household: { include: { members: true } },
        policyVersion: { include: { policy: true } },
        applicantMember: true,
        eligibilityAssessments: { orderBy: { assessedAt: 'desc' }, take: 1 },
        fieldVerifications: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(`Indigent application ${input.applicationId} not found.`);
    }
    if (input.expectedVersion !== undefined && app.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `Application version mismatch: expected ${input.expectedVersion}, found ${app.version}.`,
      );
    }

    const latestAssessment = app.eligibilityAssessments[0] ?? null;
    const hasConfirmedField = app.fieldVerifications.some((fv) => fv.status === 'completed_confirmed');
    const policySnapshotSha = extractPolicySnapshotSha(
      app.policySnapshotJson,
      app.policyVersion.policySnapshotSha256,
    );

    const validation = validateApplicationDecision({
      applicationRef: app.applicationRef,
      currentStatus: app.status,
      createdBy: app.createdBy,
      decidedBy: input.decidedBy,
      outcome: input.outcome,
      declineReasonCode: input.declineReasonCode ?? null,
      decisionNote: input.decisionNote,
      policySnapshotSha256: policySnapshotSha,
      hasUnavailableExternalVerification: latestAssessment?.hasUnavailableExternalVerification ?? false,
      hasConfirmedFieldVerification: hasConfirmedField,
    });

    if (validation.sodViolation) {
      throw new IndigentLifecycleSodError(validation.errors.join(' '));
    }
    if (!validation.valid) {
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    const updatedApp = await tx.db.indigentApplication.update({
      where: { id: app.id },
      data: {
        status: validation.nextApplicationStatus,
        decisionBy: input.decidedBy,
        decisionAt: new Date(),
        declineReasonCode: input.outcome === 'declined' ? (input.declineReasonCode ?? null) : null,
        decisionNote: input.decisionNote.trim(),
        decisionSnapshotSha256: validation.decisionSnapshotSha256,
        additionalInfoRequestedNote:
          input.outcome === 'additional_info_requested'
            ? input.decisionNote.trim()
            : app.additionalInfoRequestedNote,
        version: { increment: 1 },
      },
    });

    if (input.outcome !== 'approved') {
      return { application: updatedApp, beneficiary: null, registration: null };
    }

    // Atomically upsert Beneficiary and create IndigentRegistration pinned to the policy version
    const primaryMember =
      app.applicantMember ??
      app.household.members.find((m) => m.isPrimaryApplicant) ??
      app.household.members[0] ??
      null;

    const beneficiaryRef = input.beneficiaryRefOverride ?? deriveBeneficiaryRef(app.household.householdRef);

    let beneficiary = await tx.db.beneficiary.findFirst({
      where: { householdId: app.householdId },
    });
    if (!beneficiary) {
      beneficiary = await tx.db.beneficiary.create({
        data: {
          municipalityId: tx.tenantId,
          beneficiaryRef,
          householdId: app.householdId,
          householdMemberId: primaryMember?.id ?? null,
          primaryNameDisplay: primaryMember?.fullNameDisplay ?? app.household.householdRef,
          idType: primaryMember?.idType ?? 'sworn_affidavit_no_id',
          idNumberHash: primaryMember?.idNumberHash ?? '0'.repeat(64),
          idLastFour: primaryMember?.idLastFour ?? null,
          accountAssociationMode: app.household.accountAssociationMode,
          hasMunicipalAccount: app.hasMunicipalAccount,
          municipalAccountRef: app.municipalAccountRef,
          wardCode: app.household.wardCode,
          status: 'active',
          registeredBy: input.decidedBy,
          isSynthetic: app.isSynthetic,
        },
      });
    } else if (beneficiary.status !== 'active') {
      beneficiary = await tx.db.beneficiary.update({
        where: { id: beneficiary.id },
        data: {
          status: 'active',
          version: { increment: 1 },
        },
      });
    }

    const effectiveFromIso = input.effectiveFrom ?? toIsoDateString(new Date());
    const window = computeRegistrationValidityWindow({
      effectiveFrom: effectiveFromIso,
      registrationValidityMonths: app.policyVersion.registrationValidityMonths,
      renewalNoticeDays: app.policyVersion.renewalNoticeDays,
    });
    const registrationRef = input.registrationRefOverride ?? deriveRegistrationRef(app.applicationRef);

    const existingReg = await tx.db.indigentRegistration.findFirst({
      where: { registrationRef },
      include: {
        beneficiary: true,
        household: true,
        application: true,
        policyVersion: { include: { policy: true } },
      },
    });

    const registration =
      existingReg ??
      (await tx.db.indigentRegistration.create({
        data: {
          municipalityId: tx.tenantId,
          registrationRef,
          beneficiaryId: beneficiary.id,
          householdId: app.householdId,
          applicationId: app.id,
          policyVersionId: app.policyVersionId,
          policySnapshotSha256: policySnapshotSha,
          eligibilityAssessmentId: input.eligibilityAssessmentId ?? latestAssessment?.id ?? null,
          status: 'active',
          effectiveFrom: toUtcDate(window.effectiveFrom),
          effectiveTo: toUtcDate(window.effectiveTo),
          renewalDueDate: toUtcDate(window.renewalDueDate),
          submittedBy: app.createdBy,
          approvedBy: input.decidedBy,
          approvalNote: input.decisionNote.trim(),
          decisionSnapshotSha256: validation.decisionSnapshotSha256,
          essentialServicesProtected: true,
          isSynthetic: app.isSynthetic,
        },
        include: {
          beneficiary: true,
          household: true,
          application: true,
          policyVersion: { include: { policy: true } },
        },
      }));

    return { application: updatedApp, beneficiary, registration };
  }

  async updateRegistrationStatus(
    tx: TenantTx,
    input: UpdateRegistrationStatusRepoInput,
  ): Promise<IndigentRegistrationWithRelations> {
    const reg = await tx.db.indigentRegistration.findFirst({
      where: { id: input.registrationId },
    });
    if (!reg) {
      throw new IndigentEntityNotFoundError(`Indigent registration ${input.registrationId} not found.`);
    }
    if (input.expectedVersion !== undefined && reg.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `Registration version mismatch: expected ${input.expectedVersion}, found ${reg.version}.`,
      );
    }

    const check = validateRegistrationStatusTransition({
      currentStatus: reg.status,
      targetStatus: input.targetStatus,
      actor: input.actor,
      reason: input.reason,
    });
    if (!check.valid) {
      throw new IndigentInvalidStateError(check.errors.join(' '));
    }

    const now = new Date();
    const updated = await tx.db.indigentRegistration.update({
      where: { id: reg.id },
      data: {
        status: input.targetStatus,
        ...(input.targetStatus === 'suspended'
          ? {
              suspensionReason: input.reason.trim(),
              suspendedBy: input.actor,
              suspendedAt: now,
            }
          : {}),
        ...(input.targetStatus === 'deregistered'
          ? {
              deregistrationReason: input.reason.trim(),
              deregisteredBy: input.actor,
              deregisteredAt: now,
            }
          : {}),
        essentialServicesProtected: true,
        version: { increment: 1 },
      },
      include: {
        beneficiary: true,
        household: true,
        application: true,
        policyVersion: { include: { policy: true } },
      },
    });

    // Synchronise beneficiary status transparently without disconnecting services
    const nextBenStatus: BeneficiaryStatus =
      input.targetStatus === 'suspended'
        ? 'suspended'
        : input.targetStatus === 'deregistered'
          ? 'deregistered'
          : 'active';
    await tx.db.beneficiary.update({
      where: { id: reg.beneficiaryId },
      data: { status: nextBenStatus, version: { increment: 1 } },
    });

    return updated;
  }

  async submitRenewalApplication(
    tx: TenantTx,
    input: SubmitRenewalRepoInput,
  ): Promise<RenewalApplicationWithRelations> {
    const reg = await tx.db.indigentRegistration.findFirst({
      where: { id: input.registrationId },
    });
    if (!reg) {
      throw new IndigentEntityNotFoundError(`Indigent registration ${input.registrationId} not found.`);
    }

    let policyVersionId = input.policyVersionId ?? reg.policyVersionId;
    if (!input.policyVersionId) {
      const latestApproved = await tx.db.indigentPolicyVersion.findFirst({
        where: { status: 'approved' },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
      });
      if (latestApproved) {
        policyVersionId = latestApproved.id;
      }
    }

    const existing = await tx.db.renewalApplication.findFirst({
      where: { renewalRef: input.renewalRef },
      include: {
        registration: true,
        beneficiary: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
    if (existing) {
      return existing;
    }

    return tx.db.renewalApplication.create({
      data: {
        municipalityId: tx.tenantId,
        renewalRef: input.renewalRef,
        registrationId: reg.id,
        beneficiaryId: reg.beneficiaryId,
        householdId: reg.householdId,
        policyVersionId,
        channel: input.channel,
        declaredGrossMonthlyIncomeZar:
          input.declaredGrossMonthlyIncomeZar !== undefined && input.declaredGrossMonthlyIncomeZar !== null
            ? new Prisma.Decimal(input.declaredGrossMonthlyIncomeZar)
            : null,
        hasHouseholdChanges: input.hasHouseholdChanges ?? false,
        changeSummary: input.changeSummary ?? null,
        supportingDocumentIds: input.supportingDocumentIds ?? [],
        alternativeEvidenceUsed: input.alternativeEvidenceUsed ?? false,
        status: 'submitted',
        submittedBy: input.submittedBy,
        isSynthetic: input.isSynthetic ?? reg.isSynthetic,
      },
      include: {
        registration: true,
        beneficiary: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async decideRenewalApplication(
    tx: TenantTx,
    input: DecideRenewalRepoInput,
  ): Promise<RenewalApplicationWithRelations> {
    const renewal = await tx.db.renewalApplication.findFirst({
      where: { id: input.renewalApplicationId },
      include: {
        registration: true,
        policyVersion: true,
      },
    });
    if (!renewal) {
      throw new IndigentEntityNotFoundError(`Renewal application ${input.renewalApplicationId} not found.`);
    }
    if (input.expectedVersion !== undefined && renewal.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `Renewal version mismatch: expected ${input.expectedVersion}, found ${renewal.version}.`,
      );
    }
    if (renewal.status === 'approved' || renewal.status === 'declined') {
      throw new IndigentInvalidStateError(
        `Renewal application ${renewal.renewalRef} has already been decided (${renewal.status}).`,
      );
    }

    const sod = validateActorIndependence(
      renewal.submittedBy,
      input.decidedBy,
      'renewal_application_decision',
    );
    if (!sod.valid) {
      throw new IndigentLifecycleSodError(sod.error ?? 'Segregation of Duties violation.');
    }

    let newEffectiveFrom: Date | null = null;
    let newEffectiveTo: Date | null = null;

    if (input.outcome === 'approved') {
      const effectiveFromIso = input.effectiveFrom ?? toIsoDateString(new Date());
      const window = computeRegistrationValidityWindow({
        effectiveFrom: effectiveFromIso,
        registrationValidityMonths: renewal.policyVersion.registrationValidityMonths,
        renewalNoticeDays: renewal.policyVersion.renewalNoticeDays,
      });
      newEffectiveFrom = toUtcDate(window.effectiveFrom);
      newEffectiveTo = toUtcDate(window.effectiveTo);

      await tx.db.indigentRegistration.update({
        where: { id: renewal.registrationId },
        data: {
          status: 'active',
          policyVersionId: renewal.policyVersionId,
          policySnapshotSha256: renewal.policyVersion.policySnapshotSha256,
          effectiveFrom: newEffectiveFrom,
          effectiveTo: newEffectiveTo,
          renewalDueDate: toUtcDate(window.renewalDueDate),
          essentialServicesProtected: true,
          version: { increment: 1 },
        },
      });
      await tx.db.beneficiary.update({
        where: { id: renewal.beneficiaryId },
        data: { status: 'active', version: { increment: 1 } },
      });
    }

    return tx.db.renewalApplication.update({
      where: { id: renewal.id },
      data: {
        status: input.outcome,
        decidedBy: input.decidedBy,
        decidedAt: new Date(),
        decisionReason: input.decisionReason.trim(),
        newEffectiveFrom,
        newEffectiveTo,
        version: { increment: 1 },
      },
      include: {
        registration: true,
        beneficiary: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async createReassessment(
    tx: TenantTx,
    input: CreateReassessmentRepoInput,
  ): Promise<ReassessmentWithRelations> {
    const reg = await tx.db.indigentRegistration.findFirst({
      where: { id: input.registrationId },
      include: { policyVersion: true },
    });
    if (!reg) {
      throw new IndigentEntityNotFoundError(`Indigent registration ${input.registrationId} not found.`);
    }

    const existing = await tx.db.reassessment.findFirst({
      where: { reassessmentRef: input.reassessmentRef },
      include: {
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
    if (existing) {
      return existing;
    }

    const targetPolicyVersion = input.policyVersionId
      ? await tx.db.indigentPolicyVersion.findFirst({ where: { id: input.policyVersionId } })
      : reg.policyVersion;
    if (!targetPolicyVersion) {
      throw new IndigentEntityNotFoundError('Target indigent policy version not found.');
    }

    const evaluation = evaluateReassessment({
      triggerType: input.triggerType,
      reassessedMonthlyIncomeZar: input.reassessedMonthlyIncomeZar ?? null,
      policyIncomeThresholdZar: targetPolicyVersion.incomeThresholdZar.toFixed(2),
    });

    return tx.db.reassessment.create({
      data: {
        municipalityId: tx.tenantId,
        reassessmentRef: input.reassessmentRef,
        registrationId: reg.id,
        householdId: reg.householdId,
        policyVersionId: targetPolicyVersion.id,
        triggerType: input.triggerType,
        triggerReason: input.triggerReason.trim(),
        reassessedMonthlyIncomeZar:
          evaluation.reassessedMonthlyIncomeZar !== null
            ? new Prisma.Decimal(evaluation.reassessedMonthlyIncomeZar)
            : null,
        policyIncomeThresholdZar: new Prisma.Decimal(evaluation.policyIncomeThresholdZar),
        hasMissingIncomeData: evaluation.hasMissingIncomeData,
        recommendedAction: evaluation.recommendedAction,
        requiresAuthorisedReview: true,
        status: 'open',
        initiatedBy: input.initiatedBy,
        isSynthetic: input.isSynthetic ?? reg.isSynthetic,
      },
      include: {
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async verifyReassessment(
    tx: TenantTx,
    input: VerifyReassessmentRepoInput,
  ): Promise<ReassessmentWithRelations> {
    const reassessment = await tx.db.reassessment.findFirst({
      where: { id: input.reassessmentId },
    });
    if (!reassessment) {
      throw new IndigentEntityNotFoundError(`Reassessment ${input.reassessmentId} not found.`);
    }
    if (input.expectedVersion !== undefined && reassessment.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `Reassessment version mismatch: expected ${input.expectedVersion}, found ${reassessment.version}.`,
      );
    }

    const sod = validateActorIndependence(
      reassessment.initiatedBy,
      input.verifiedBy,
      'reassessment_verification',
    );
    if (!sod.valid) {
      throw new IndigentLifecycleSodError(sod.error ?? 'Segregation of Duties violation.');
    }

    return tx.db.reassessment.update({
      where: { id: reassessment.id },
      data: {
        status: input.outcomeStatus,
        verifiedBy: input.verifiedBy,
        verifiedAt: new Date(),
        verificationNote: input.verificationNote.trim(),
        version: { increment: 1 },
      },
      include: {
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async lodgeAppeal(tx: TenantTx, input: LodgeAppealRepoInput): Promise<AppealWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { id: input.applicationId },
      include: { policyVersion: true },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(`Indigent application ${input.applicationId} not found.`);
    }

    const existing = await tx.db.appeal.findFirst({
      where: { appealRef: input.appealRef },
      include: {
        application: true,
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
        decisions: { orderBy: { decisionRound: 'asc' } },
      },
    });
    if (existing) {
      return existing;
    }

    let registration: IndigentRegistration | null = null;
    if (input.registrationId) {
      registration = await tx.db.indigentRegistration.findFirst({
        where: { id: input.registrationId },
      });
      if (!registration) {
        throw new IndigentEntityNotFoundError(`Indigent registration ${input.registrationId} not found.`);
      }
    }

    const isDeclinedApp = app.status === 'declined';
    const isAdverseReg =
      registration !== null &&
      (registration.status === 'suspended' || registration.status === 'deregistered');
    if (!isDeclinedApp && !isAdverseReg) {
      throw new IndigentInvalidStateError(
        `Appeals may only be lodged against a declined application or a suspended/deregistered registration (current status: ${app.status}).`,
      );
    }

    const decisionDate =
      (isAdverseReg ? (registration?.deregisteredAt ?? registration?.suspendedAt) : app.decisionAt) ??
      new Date();
    const originalDecisionBy =
      (isAdverseReg ? (registration?.deregisteredBy ?? registration?.suspendedBy) : app.decisionBy) ??
      'unknown-decision-officer';

    const lodgedDateIso = input.lodgedDateIso ?? toIsoDateString(new Date());
    const windowCheck = validateAppealLodgement({
      decisionDateIso: toIsoDateString(decisionDate),
      lodgedDateIso,
      appealWindowDays: app.policyVersion.appealWindowDays,
      appealGrounds: input.appealGrounds,
      lateSubmissionJustification: input.lateSubmissionJustification ?? null,
    });
    if (!windowCheck.valid) {
      throw new IndigentInvalidStateError(windowCheck.errors.join(' '));
    }

    return tx.db.appeal.create({
      data: {
        municipalityId: tx.tenantId,
        appealRef: input.appealRef,
        applicationId: app.id,
        registrationId: registration?.id ?? null,
        householdId: app.householdId,
        policyVersionId: app.policyVersionId,
        appealGrounds: input.appealGrounds.trim(),
        supportingDocumentIds: input.supportingDocumentIds ?? [],
        declineDecisionRef: app.declineReasonCode ?? registration?.registrationRef ?? null,
        originalDecisionBy,
        appealWindowDeadline: toUtcDate(windowCheck.appealWindowDeadline),
        isWithinWindow: windowCheck.isWithinWindow,
        lateSubmissionJustification: input.lateSubmissionJustification ?? null,
        status: 'lodged',
        lodgedBy: input.lodgedBy,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
      include: {
        application: true,
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
        decisions: { orderBy: { decisionRound: 'asc' } },
      },
    });
  }

  async decideAppeal(tx: TenantTx, input: DecideAppealRepoInput): Promise<DecideAppealRepoResult> {
    const appeal = await tx.db.appeal.findFirst({
      where: { id: input.appealId },
      include: {
        application: {
          include: {
            household: { include: { members: true } },
            applicantMember: true,
            eligibilityAssessments: { orderBy: { assessedAt: 'desc' }, take: 1 },
          },
        },
        registration: true,
        policyVersion: { include: { policy: true } },
        decisions: { orderBy: { decisionRound: 'asc' } },
      },
    });
    if (!appeal) {
      throw new IndigentEntityNotFoundError(`Indigent appeal ${input.appealId} not found.`);
    }
    if (input.expectedVersion !== undefined && appeal.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `Appeal version mismatch: expected ${input.expectedVersion}, found ${appeal.version}.`,
      );
    }

    const existingDec = appeal.decisions.find((d) => d.decisionRef === input.decisionRef);
    if (existingDec) {
      const fullAppeal = await tx.db.appeal.findFirstOrThrow({
        where: { id: appeal.id },
        include: {
          application: true,
          registration: true,
          household: true,
          policyVersion: { include: { policy: true } },
          decisions: { orderBy: { decisionRound: 'asc' } },
        },
      });
      const existingReg = existingDec.resultingRegistrationId
        ? await tx.db.indigentRegistration.findFirst({
            where: { id: existingDec.resultingRegistrationId },
            include: {
              beneficiary: true,
              household: true,
              application: true,
              policyVersion: { include: { policy: true } },
            },
          })
        : null;
      return { appeal: fullAppeal, decision: existingDec, resultingRegistration: existingReg };
    }

    const nextRound = appeal.decisions.length + 1;
    const policySnapshotSha = extractPolicySnapshotSha(
      appeal.application.policySnapshotJson,
      appeal.policyVersion.policySnapshotSha256,
    );

    const sodCheck = validateAppealDecisionSod({
      appealRef: appeal.appealRef,
      decisionRound: nextRound,
      outcome: input.outcome,
      decisionRationale: input.decisionRationale,
      policyVersionSnapshotSha256: policySnapshotSha,
      originalDecisionBy: appeal.originalDecisionBy,
      lodgedBy: appeal.lodgedBy,
      decidedBy: input.decidedBy,
    });
    if (sodCheck.sodViolation) {
      throw new IndigentLifecycleSodError(sodCheck.errors.join(' '));
    }
    if (!sodCheck.valid) {
      throw new IndigentInvalidStateError(sodCheck.errors.join(' '));
    }

    let resultingRegistration: IndigentRegistrationWithRelations | null = null;

    if (input.outcome === 'overturned') {
      // Overturning an adverse decision registers/reinstates the beneficiary with full lineage
      await tx.db.indigentApplication.update({
        where: { id: appeal.applicationId },
        data: {
          status: 'approved',
          decisionBy: input.decidedBy,
          decisionAt: new Date(),
          declineReasonCode: null,
          decisionNote: `Overturned on appeal (${appeal.appealRef}): ${input.decisionRationale.trim()}`,
          decisionSnapshotSha256: sodCheck.decisionSnapshotSha256,
          version: { increment: 1 },
        },
      });

      if (appeal.registrationId) {
        resultingRegistration = await tx.db.indigentRegistration.update({
          where: { id: appeal.registrationId },
          data: {
            status: 'reinstated_on_appeal',
            essentialServicesProtected: true,
            version: { increment: 1 },
          },
          include: {
            beneficiary: true,
            household: true,
            application: true,
            policyVersion: { include: { policy: true } },
          },
        });
        await tx.db.beneficiary.update({
          where: { id: resultingRegistration.beneficiaryId },
          data: { status: 'active', version: { increment: 1 } },
        });
      } else {
        const app = appeal.application;
        const primaryMember =
          app.applicantMember ??
          app.household.members.find((m) => m.isPrimaryApplicant) ??
          app.household.members[0] ??
          null;
        let beneficiary = await tx.db.beneficiary.findFirst({
          where: { householdId: app.householdId },
        });
        if (!beneficiary) {
          beneficiary = await tx.db.beneficiary.create({
            data: {
              municipalityId: tx.tenantId,
              beneficiaryRef: deriveBeneficiaryRef(app.household.householdRef),
              householdId: app.householdId,
              householdMemberId: primaryMember?.id ?? null,
              primaryNameDisplay: primaryMember?.fullNameDisplay ?? app.household.householdRef,
              idType: primaryMember?.idType ?? 'sworn_affidavit_no_id',
              idNumberHash: primaryMember?.idNumberHash ?? '0'.repeat(64),
              idLastFour: primaryMember?.idLastFour ?? null,
              accountAssociationMode: app.household.accountAssociationMode,
              hasMunicipalAccount: app.hasMunicipalAccount,
              municipalAccountRef: app.municipalAccountRef,
              wardCode: app.household.wardCode,
              status: 'active',
              registeredBy: input.decidedBy,
              isSynthetic: app.isSynthetic,
            },
          });
        } else if (beneficiary.status !== 'active') {
          beneficiary = await tx.db.beneficiary.update({
            where: { id: beneficiary.id },
            data: { status: 'active', version: { increment: 1 } },
          });
        }

        const effectiveFromIso = input.effectiveFrom ?? toIsoDateString(new Date());
        const window = computeRegistrationValidityWindow({
          effectiveFrom: effectiveFromIso,
          registrationValidityMonths: appeal.policyVersion.registrationValidityMonths,
          renewalNoticeDays: appeal.policyVersion.renewalNoticeDays,
        });
        const regRef = `${deriveRegistrationRef(app.applicationRef)}-APL`;
        const existingReg = await tx.db.indigentRegistration.findFirst({
          where: { registrationRef: regRef },
          include: {
            beneficiary: true,
            household: true,
            application: true,
            policyVersion: { include: { policy: true } },
          },
        });
        resultingRegistration =
          existingReg ??
          (await tx.db.indigentRegistration.create({
            data: {
              municipalityId: tx.tenantId,
              registrationRef: regRef,
              beneficiaryId: beneficiary.id,
              householdId: app.householdId,
              applicationId: app.id,
              policyVersionId: appeal.policyVersionId,
              policySnapshotSha256: policySnapshotSha,
              eligibilityAssessmentId: app.eligibilityAssessments[0]?.id ?? null,
              status: 'reinstated_on_appeal',
              effectiveFrom: toUtcDate(window.effectiveFrom),
              effectiveTo: toUtcDate(window.effectiveTo),
              renewalDueDate: toUtcDate(window.renewalDueDate),
              submittedBy: appeal.lodgedBy,
              approvedBy: input.decidedBy,
              approvalNote: `Registered via appeal overturn (${appeal.appealRef}): ${input.decisionRationale.trim()}`,
              decisionSnapshotSha256: sodCheck.decisionSnapshotSha256,
              essentialServicesProtected: true,
              isSynthetic: appeal.isSynthetic,
            },
            include: {
              beneficiary: true,
              household: true,
              application: true,
              policyVersion: { include: { policy: true } },
            },
          }));
      }
    } else if (input.outcome === 'remitted_for_reassessment') {
      await tx.db.indigentApplication.update({
        where: { id: appeal.applicationId },
        data: {
          status: 'pending_review',
          decisionNote: `Remitted for reassessment (${appeal.appealRef}): ${input.decisionRationale.trim()}`,
          version: { increment: 1 },
        },
      });
    }

    const decision = await tx.db.appealDecision.create({
      data: {
        municipalityId: tx.tenantId,
        decisionRef: input.decisionRef,
        appealId: appeal.id,
        decisionRound: nextRound,
        outcome: input.outcome,
        decisionRationale: input.decisionRationale.trim(),
        policyVersionSnapshotSha256: policySnapshotSha,
        decisionSnapshotSha256: sodCheck.decisionSnapshotSha256,
        originalDecisionBy: appeal.originalDecisionBy,
        lodgedBy: appeal.lodgedBy,
        decidedBy: input.decidedBy,
        resultingRegistrationId: resultingRegistration?.id ?? null,
        isSynthetic: appeal.isSynthetic,
      },
    });

    const updatedAppeal = await tx.db.appeal.update({
      where: { id: appeal.id },
      data: {
        status: input.outcome,
        registrationId: resultingRegistration?.id ?? appeal.registrationId,
        version: { increment: 1 },
      },
      include: {
        application: true,
        registration: true,
        household: true,
        policyVersion: { include: { policy: true } },
        decisions: { orderBy: { decisionRound: 'asc' } },
      },
    });

    return { appeal: updatedAppeal, decision, resultingRegistration };
  }

  /**
   * Idempotently imports Phase 4C Sprint 9 synthetic fixtures (Scenarios #9, #10, #14, #15 & #16 continuity).
   * Safe to replay repeatedly with zero duplicates.
   */
  async importSyntheticIndigentSprint9(
    tx: TenantTx,
    dataset: SyntheticIndigentSprint9Dataset,
  ): Promise<SyntheticIndigentSprint9ImportSummary> {
    let decisionsApplied = 0;
    let beneficiariesImported = 0;
    let registrationsImported = 0;
    let renewalsImported = 0;
    let reassessmentsImported = 0;
    let appealsImported = 0;
    let appealDecisionsImported = 0;

    // 1. Application decisions (Scenarios #9, #10, #16 continuity, and #15 decline precursor)
    for (const dec of dataset.applicationDecisions) {
      const app = await tx.db.indigentApplication.findFirst({
        where: { applicationRef: dec.applicationRef },
      });
      if (!app) continue;

      // Check whether already decided or already has an appeal (replay safety for remitted 7005)
      const existingAppeal = await tx.db.appeal.findFirst({ where: { applicationId: app.id } });
      if (app.status === 'approved' || app.status === 'declined' || existingAppeal) {
        if (dec.outcome === 'approved' && dec.registrationRef) {
          const existingReg = await tx.db.indigentRegistration.findFirst({
            where: { registrationRef: dec.registrationRef },
          });
          if (existingReg) {
            registrationsImported += 1;
            beneficiariesImported += 1;
          }
        }
        decisionsApplied += 1;
        continue;
      }

      // Ensure application is in a decidable state before applying decision
      if (app.status === 'draft' || app.status === 'additional_info_requested') {
        await tx.db.indigentApplication.update({
          where: { id: app.id },
          data: { status: 'pending_review', version: { increment: 1 } },
        });
      }

      const res = await this.decideApplication(tx, {
        applicationId: app.id,
        outcome: dec.outcome,
        declineReasonCode: dec.declineReasonCode,
        decisionNote: dec.decisionNote,
        effectiveFrom: dec.effectiveFrom,
        decidedBy: dec.decidedBy,
        beneficiaryRefOverride: dec.beneficiaryRef,
        registrationRefOverride: dec.registrationRef,
      });
      decisionsApplied += 1;
      if (res.beneficiary) beneficiariesImported += 1;
      if (res.registration) registrationsImported += 1;
    }

    // 2. Scenario #14: Historical expired registration on pensioner household (essentialServicesProtected = true)
    const expSpec = dataset.expiredRegistration;
    const expHh = await tx.db.household.findFirst({
      where: { householdRef: expSpec.householdRef },
      include: { members: true },
    });
    const expApp = await tx.db.indigentApplication.findFirst({
      where: { applicationRef: expSpec.applicationRef },
      include: { policyVersion: true, applicantMember: true },
    });
    if (expHh && expApp) {
      const primaryMember =
        expApp.applicantMember ?? expHh.members.find((m) => m.isPrimaryApplicant) ?? expHh.members[0] ?? null;
      let expBen = await tx.db.beneficiary.findFirst({
        where: { householdId: expHh.id },
      });
      if (!expBen) {
        expBen = await tx.db.beneficiary.create({
          data: {
            municipalityId: tx.tenantId,
            beneficiaryRef: expSpec.beneficiaryRef,
            householdId: expHh.id,
            householdMemberId: primaryMember?.id ?? null,
            primaryNameDisplay: primaryMember?.fullNameDisplay ?? expHh.householdRef,
            idType: primaryMember?.idType ?? 'sa_id',
            idNumberHash: primaryMember?.idNumberHash ?? '0'.repeat(64),
            idLastFour: primaryMember?.idLastFour ?? null,
            accountAssociationMode: expHh.accountAssociationMode,
            hasMunicipalAccount: expApp.hasMunicipalAccount,
            municipalAccountRef: expApp.municipalAccountRef,
            wardCode: expHh.wardCode,
            status: 'active',
            registeredBy: expSpec.approvedBy,
            isSynthetic: true,
          },
        });
      }
      beneficiariesImported += 1;

      const existingExpReg = await tx.db.indigentRegistration.findFirst({
        where: { registrationRef: expSpec.registrationRef },
      });
      if (!existingExpReg) {
        const snapSha = extractPolicySnapshotSha(
          expApp.policySnapshotJson,
          expApp.policyVersion.policySnapshotSha256,
        );
        await tx.db.indigentRegistration.create({
          data: {
            municipalityId: tx.tenantId,
            registrationRef: expSpec.registrationRef,
            beneficiaryId: expBen.id,
            householdId: expHh.id,
            applicationId: expApp.id,
            policyVersionId: expApp.policyVersionId,
            policySnapshotSha256: snapSha,
            status: 'expired',
            effectiveFrom: toUtcDate(expSpec.effectiveFrom),
            effectiveTo: toUtcDate(expSpec.effectiveTo),
            renewalDueDate: toUtcDate(expSpec.renewalDueDate),
            submittedBy: expSpec.submittedBy,
            approvedBy: expSpec.approvedBy,
            approvalNote: expSpec.approvalNote,
            decisionSnapshotSha256: snapSha,
            essentialServicesProtected: true,
            isSynthetic: true,
          },
        });
      }
      registrationsImported += 1;
    }

    // 3. Renewals (Scenario #14)
    for (const ren of dataset.renewals) {
      const reg = await tx.db.indigentRegistration.findFirst({
        where: { registrationRef: ren.registrationRef },
      });
      if (!reg) continue;
      await this.submitRenewalApplication(tx, {
        registrationId: reg.id,
        renewalRef: ren.renewalRef,
        channel: ren.channel,
        declaredGrossMonthlyIncomeZar: ren.declaredGrossMonthlyIncomeZar,
        hasHouseholdChanges: ren.hasHouseholdChanges,
        changeSummary: ren.changeSummary,
        alternativeEvidenceUsed: ren.alternativeEvidenceUsed,
        submittedBy: ren.submittedBy,
        isSynthetic: true,
      });
      renewalsImported += 1;
    }

    // 4. Reassessments (Scenario #14 renewal + NULL != 0 income check)
    for (const reass of dataset.reassessments) {
      const reg = await tx.db.indigentRegistration.findFirst({
        where: { registrationRef: reass.registrationRef },
      });
      if (!reg) continue;
      await this.createReassessment(tx, {
        registrationId: reg.id,
        reassessmentRef: reass.reassessmentRef,
        triggerType: reass.triggerType,
        triggerReason: reass.triggerReason,
        reassessedMonthlyIncomeZar: reass.reassessedMonthlyIncomeZar,
        initiatedBy: reass.initiatedBy,
        isSynthetic: true,
      });
      reassessmentsImported += 1;
    }

    // 5. Appeals & Independent Appeal Decisions (Scenario #15)
    for (const apl of dataset.appeals) {
      const app = await tx.db.indigentApplication.findFirst({
        where: { applicationRef: apl.applicationRef },
      });
      if (!app) continue;

      const appeal = await this.lodgeAppeal(tx, {
        applicationId: app.id,
        appealRef: apl.appealRef,
        appealGrounds: apl.appealGrounds,
        lodgedBy: apl.lodgedBy,
        lodgedDateIso: apl.lodgedDateIso,
        isSynthetic: true,
      });
      appealsImported += 1;

      await this.decideAppeal(tx, {
        appealId: appeal.id,
        decisionRef: apl.decisionRef,
        outcome: apl.decisionOutcome,
        decisionRationale: apl.decisionRationale,
        decidedBy: apl.decidedBy,
      });
      appealDecisionsImported += 1;
    }

    return {
      metroCode: dataset.metroCode,
      decisionsApplied,
      beneficiariesImported,
      registrationsImported,
      renewalsImported,
      reassessmentsImported,
      appealsImported,
      appealDecisionsImported,
      isSynthetic: true,
    };
  }
}
