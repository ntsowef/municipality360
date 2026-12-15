import {
  assessHouseholdEligibility,
  evaluateSocioeconomicProfile,
  maskPersonalName,
  runSimulatedExternalVerification,
  validateEligibilityReviewSod,
  type SyntheticIndigentSprint8Dataset,
} from '@m360/indigent-engine';

import {
  Prisma,
  type Document,
  type DocumentVerificationStatus,
  type EligibilityAssessment,
  type EligibilityOutcome,
  type FieldVerification,
  type FieldVerificationStatus,
  type Household,
  type HouseholdMember,
  type IncomeDeclaration,
  type IncomeSourceType,
  type IndigentApplication,
  type IndigentPolicy,
  type IndigentPolicyVersion,
  type SocioeconomicAssessment,
  type VerificationProviderType,
  type VerificationRequest,
  type VerificationRequestStatus,
  type VerificationResult,
} from '../generated/tenant-prisma/client.js';
import {
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
} from './indigent-foundation.repository.js';
import type { TenantTx } from './tenant-context.js';

export class IndigentAssessmentSodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentAssessmentSodError';
  }
}

export type IncomeDeclarationWithRelations = IncomeDeclaration & {
  application: IndigentApplication;
  householdMember: HouseholdMember | null;
  document: Document | null;
};

export type SocioeconomicAssessmentWithRelations = SocioeconomicAssessment & {
  application: IndigentApplication;
  household: Household;
};

export type EligibilityAssessmentWithRelations = EligibilityAssessment & {
  application: IndigentApplication & { household: Household };
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export type VerificationRequestWithRelations = VerificationRequest & {
  application: IndigentApplication;
  subjectMember: HouseholdMember | null;
  results: VerificationResult[];
};

export type FieldVerificationWithRelations = FieldVerification & {
  application: IndigentApplication;
  household: Household;
};

export interface IndigentAssessmentSummary {
  totalIncomeDeclarations: number;
  undeclaredIncomeDeclarations: number;
  verifiedIncomeDeclarations: number;
  alternativeEvidenceDeclarations: number;
  totalSocioeconomicAssessments: number;
  totalEligibilityAssessments: number;
  meetsCriteriaCount: number;
  exceedsThresholdReviewCount: number;
  manualReviewRequiredCount: number;
  insufficientInformationCount: number;
  reviewedEligibilityAssessments: number;
  totalVerificationRequests: number;
  unavailableVerificationCount: number;
  totalFieldVerifications: number;
  completedConfirmedFieldVisits: number;
  scheduledFieldVisits: number;
  hasSyntheticData: boolean;
}

export interface RecordIncomeDeclarationRepoInput {
  applicationId: string;
  householdMemberId?: string | null;
  declarationRef: string;
  sourceType: IncomeSourceType;
  declaredMonthlyAmountZar: string | null;
  documentId?: string | null;
  documentVerificationStatus?: DocumentVerificationStatus;
  notes?: string | null;
  recordedBy: string;
  isSynthetic?: boolean;
}

export interface VerifyApplicationDocumentRepoInput {
  incomeDeclarationId: string;
  documentVerificationStatus: DocumentVerificationStatus;
  documentId?: string | null;
  notes?: string | null;
  verifiedBy: string;
}

export interface RequestExternalVerificationRepoInput {
  applicationId: string;
  subjectMemberId?: string | null;
  requestRef: string;
  providerType: VerificationProviderType;
  authorisationBasis: string;
  simulateUnavailable?: boolean;
  simulateDiscrepancy?: boolean;
  requestedBy: string;
  correlationId: string;
  isSynthetic?: boolean;
}

export interface ScheduleFieldVerificationRepoInput {
  applicationId: string;
  visitRef: string;
  assignedOfficer: string;
  scheduledDate: string;
  wardCode?: string | null;
  fieldNotes?: string | null;
  isSynthetic?: boolean;
}

export interface CompleteFieldVerificationRepoInput {
  fieldVerificationId: string;
  expectedVersion: number;
  status: FieldVerificationStatus;
  visitedAt?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  residencyConfirmed?: boolean | null;
  dwellingConfirmed?: boolean | null;
  householdCompositionConfirmed?: boolean | null;
  evidenceDocumentIds?: string[];
  fieldNotes?: string | null;
  completedBy: string;
}

export interface SyntheticIndigentSprint8ImportSummary {
  metroCode: string;
  incomeDeclarationsImported: number;
  verificationRequestsImported: number;
  fieldVerificationsImported: number;
  socioeconomicAssessmentsComputed: number;
  eligibilityAssessmentsComputed: number;
  asOf: string;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}

export class IndigentAssessmentRepository {
  async getAssessmentSummary(tx: TenantTx): Promise<IndigentAssessmentSummary> {
    const m = { municipalityId: tx.tenantId };
    const totalIncomeDeclarations = await tx.db.incomeDeclaration.count({ where: m });
    const undeclaredIncomeDeclarations = await tx.db.incomeDeclaration.count({
      where: {
        ...m,
        OR: [{ sourceType: 'undeclared' }, { declaredMonthlyAmountZar: null }],
      },
    });
    const verifiedIncomeDeclarations = await tx.db.incomeDeclaration.count({
      where: { ...m, documentVerificationStatus: 'verified' },
    });
    const alternativeEvidenceDeclarations = await tx.db.incomeDeclaration.count({
      where: { ...m, documentVerificationStatus: 'alternative_accepted' },
    });
    const totalSocioeconomicAssessments = await tx.db.socioeconomicAssessment.count({ where: m });
    const totalEligibilityAssessments = await tx.db.eligibilityAssessment.count({ where: m });
    const meetsCriteriaCount = await tx.db.eligibilityAssessment.count({
      where: { ...m, recommendedOutcome: 'meets_criteria_for_review' },
    });
    const exceedsThresholdReviewCount = await tx.db.eligibilityAssessment.count({
      where: { ...m, recommendedOutcome: 'exceeds_threshold_review' },
    });
    const manualReviewRequiredCount = await tx.db.eligibilityAssessment.count({
      where: { ...m, recommendedOutcome: 'manual_review_required' },
    });
    const insufficientInformationCount = await tx.db.eligibilityAssessment.count({
      where: { ...m, recommendedOutcome: 'insufficient_information' },
    });
    const reviewedEligibilityAssessments = await tx.db.eligibilityAssessment.count({
      where: { ...m, reviewedBy: { not: null } },
    });
    const totalVerificationRequests = await tx.db.verificationRequest.count({ where: m });
    const unavailableVerificationCount = await tx.db.verificationResult.count({
      where: {
        ...m,
        OR: [{ providerAvailable: false }, { outcome: 'provider_unavailable' }],
      },
    });
    const totalFieldVerifications = await tx.db.fieldVerification.count({ where: m });
    const completedConfirmedFieldVisits = await tx.db.fieldVerification.count({
      where: { ...m, status: 'completed_confirmed' },
    });
    const scheduledFieldVisits = await tx.db.fieldVerification.count({
      where: { ...m, status: 'scheduled' },
    });
    const synthCount = await tx.db.eligibilityAssessment.count({
      where: { ...m, isSynthetic: true },
    });

    return {
      totalIncomeDeclarations,
      undeclaredIncomeDeclarations,
      verifiedIncomeDeclarations,
      alternativeEvidenceDeclarations,
      totalSocioeconomicAssessments,
      totalEligibilityAssessments,
      meetsCriteriaCount,
      exceedsThresholdReviewCount,
      manualReviewRequiredCount,
      insufficientInformationCount,
      reviewedEligibilityAssessments,
      totalVerificationRequests,
      unavailableVerificationCount,
      totalFieldVerifications,
      completedConfirmedFieldVisits,
      scheduledFieldVisits,
      hasSyntheticData: synthCount > 0,
    };
  }

  async listIncomeDeclarations(
    tx: TenantTx,
    filter: { applicationId?: string | null; limit?: number },
  ): Promise<IncomeDeclarationWithRelations[]> {
    return tx.db.incomeDeclaration.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.applicationId ? { applicationId: filter.applicationId } : {}),
      },
      include: {
        application: true,
        householdMember: true,
        document: true,
      },
      orderBy: [{ createdAt: 'desc' }, { declarationRef: 'asc' }],
      take: Math.min(Math.max(filter.limit ?? 100, 1), 200),
    });
  }

  async recordIncomeDeclaration(
    tx: TenantTx,
    input: RecordIncomeDeclarationRepoInput,
  ): Promise<IncomeDeclarationWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: { household: { include: { members: true } } },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    if (input.householdMemberId) {
      const ok = app.household.members.some((m) => m.id === input.householdMemberId);
      if (!ok) {
        throw new IndigentEntityNotFoundError(
          `Household member '${input.householdMemberId}' does not belong to household '${app.household.householdRef}'.`,
        );
      }
    }

    if (input.documentId) {
      const doc = await tx.db.document.findFirst({
        where: { municipalityId: tx.tenantId, id: input.documentId, deletedAt: null },
      });
      if (!doc) {
        throw new IndigentEntityNotFoundError(
          `Supporting document '${input.documentId}' was not found in this tenant.`,
        );
      }
    }

    const ref = input.declarationRef.trim().toUpperCase();
    const amount =
      input.sourceType === 'undeclared' || input.declaredMonthlyAmountZar === null
        ? null
        : new Prisma.Decimal(input.declaredMonthlyAmountZar);

    const existing = await tx.db.incomeDeclaration.findUnique({
      where: { municipalityId_declarationRef: { municipalityId: tx.tenantId, declarationRef: ref } },
    });

    if (existing) {
      return tx.db.incomeDeclaration.update({
        where: { id: existing.id },
        data: {
          householdMemberId: input.householdMemberId ?? existing.householdMemberId,
          sourceType: input.sourceType,
          declaredMonthlyAmountZar: amount,
          documentId: input.documentId ?? existing.documentId,
          documentVerificationStatus: input.documentVerificationStatus ?? existing.documentVerificationStatus,
          notes: input.notes?.trim() ?? existing.notes,
          version: { increment: 1 },
        },
        include: { application: true, householdMember: true, document: true },
      });
    }

    return tx.db.incomeDeclaration.create({
      data: {
        municipalityId: tx.tenantId,
        applicationId: app.id,
        householdMemberId: input.householdMemberId ?? null,
        declarationRef: ref,
        sourceType: input.sourceType,
        declaredMonthlyAmountZar: amount,
        documentId: input.documentId ?? null,
        documentVerificationStatus: input.documentVerificationStatus ?? 'pending',
        notes: input.notes?.trim() ?? null,
        recordedBy: input.recordedBy.trim(),
        isSynthetic: input.isSynthetic ?? false,
      },
      include: { application: true, householdMember: true, document: true },
    });
  }

  async verifyApplicationDocument(
    tx: TenantTx,
    input: VerifyApplicationDocumentRepoInput,
  ): Promise<IncomeDeclarationWithRelations> {
    const existing = await tx.db.incomeDeclaration.findFirst({
      where: { municipalityId: tx.tenantId, id: input.incomeDeclarationId },
      include: { application: true },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Income declaration '${input.incomeDeclarationId}' was not found in this tenant.`,
      );
    }

    if (input.documentId) {
      const doc = await tx.db.document.findFirst({
        where: { municipalityId: tx.tenantId, id: input.documentId, deletedAt: null },
      });
      if (!doc) {
        throw new IndigentEntityNotFoundError(`Document '${input.documentId}' was not found in this tenant.`);
      }

      // Attach verified document UUID to parent application's supportingDocumentIds if not present
      const currentDocs = stringArray(existing.application.supportingDocumentIds);
      if (!currentDocs.includes(doc.id)) {
        await tx.db.indigentApplication.update({
          where: { id: existing.applicationId },
          data: {
            supportingDocumentIds: [...currentDocs, doc.id],
            ...(existing.application.status === 'submitted' ? { status: 'document_verification' } : {}),
            version: { increment: 1 },
          },
        });
      }
    }

    if (
      input.documentVerificationStatus === 'clarification_requested' &&
      (existing.application.status === 'submitted' || existing.application.status === 'document_verification')
    ) {
      await tx.db.indigentApplication.update({
        where: { id: existing.applicationId },
        data: {
          status: 'additional_info_requested',
          additionalInfoRequestedNote:
            input.notes?.trim() ?? 'Document clarification requested (never auto-rejected).',
          version: { increment: 1 },
        },
      });
    }

    return tx.db.incomeDeclaration.update({
      where: { id: existing.id },
      data: {
        documentVerificationStatus: input.documentVerificationStatus,
        documentId: input.documentId ?? existing.documentId,
        notes: input.notes?.trim() ?? existing.notes,
        verifiedBy: input.verifiedBy.trim(),
        verifiedAt: new Date(),
        version: { increment: 1 },
      },
      include: { application: true, householdMember: true, document: true },
    });
  }

  async listSocioeconomicAssessments(
    tx: TenantTx,
    filter: { applicationId?: string | null; limit?: number },
  ): Promise<SocioeconomicAssessmentWithRelations[]> {
    return tx.db.socioeconomicAssessment.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.applicationId ? { applicationId: filter.applicationId } : {}),
      },
      include: { application: true, household: true },
      orderBy: [{ assessedAt: 'desc' }],
      take: Math.min(Math.max(filter.limit ?? 100, 1), 200),
    });
  }

  async runSocioeconomicAssessment(
    tx: TenantTx,
    input: {
      applicationId: string;
      assessmentRef?: string | null;
      assessedBy: string;
      isSynthetic?: boolean;
    },
  ): Promise<SocioeconomicAssessmentWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: {
        household: { include: { members: true } },
        incomeDeclarations: true,
      },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    const profile = evaluateSocioeconomicProfile({
      declaredHouseholdSize: app.household.declaredHouseholdSize,
      dwellingType: app.household.dwellingType,
      accountAssociationMode: app.household.accountAssociationMode,
      isChildHeaded: app.household.isChildHeaded,
      isPensionerHeaded: app.household.isPensionerHeaded,
      isDisabledHeaded: app.household.isDisabledHeaded,
      members: app.household.members.map((m) => ({
        isMinor: m.isMinor,
        isPensioner: m.isPensioner,
        isDisabled: m.isDisabled,
        receivesSocialGrant: m.receivesSocialGrant,
        declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
      })),
      incomeDeclarations: app.incomeDeclarations.map((d) => ({
        sourceType: d.sourceType,
        declaredMonthlyAmountZar: d.declaredMonthlyAmountZar ? d.declaredMonthlyAmountZar.toFixed(2) : null,
      })),
    });

    const ref = (input.assessmentRef?.trim() || `SOC-${app.applicationRef}`).toUpperCase();
    const existing = await tx.db.socioeconomicAssessment.findUnique({
      where: { municipalityId_assessmentRef: { municipalityId: tx.tenantId, assessmentRef: ref } },
    });

    const data = {
      declaredHouseholdSize: profile.declaredHouseholdSize,
      recordedMemberCount: profile.recordedMemberCount,
      totalDeclaredMonthlyIncomeZar:
        profile.totalDeclaredMonthlyIncomeZar !== null
          ? new Prisma.Decimal(profile.totalDeclaredMonthlyIncomeZar)
          : null,
      undeclaredMemberCount: profile.undeclaredMemberCount,
      minorCount: profile.minorCount,
      pensionerCount: profile.pensionerCount,
      disabledCount: profile.disabledCount,
      grantRecipientCount: profile.grantRecipientCount,
      workingAgeAdultCount: profile.workingAgeAdultCount,
      dependencyRatio: profile.dependencyRatio !== null ? new Prisma.Decimal(profile.dependencyRatio) : null,
      vulnerabilityBand: profile.vulnerabilityBand,
      vulnerabilityFactorsJson: profile.vulnerabilityFactors,
      dwellingAssessmentJson: profile.dwellingAssessment,
      assessedBy: input.assessedBy.trim(),
      assessedAt: new Date(),
    };

    if (app.status === 'document_verification') {
      await tx.db.indigentApplication.update({
        where: { id: app.id },
        data: { status: 'household_assessment', version: { increment: 1 } },
      });
    }

    if (existing) {
      return tx.db.socioeconomicAssessment.update({
        where: { id: existing.id },
        data: { ...data, version: { increment: 1 } },
        include: { application: true, household: true },
      });
    }

    return tx.db.socioeconomicAssessment.create({
      data: {
        municipalityId: tx.tenantId,
        applicationId: app.id,
        householdId: app.householdId,
        assessmentRef: ref,
        ...data,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
      include: { application: true, household: true },
    });
  }

  async listEligibilityAssessments(
    tx: TenantTx,
    filter: {
      applicationId?: string | null;
      outcome?: EligibilityOutcome | null;
      limit?: number;
    },
  ): Promise<EligibilityAssessmentWithRelations[]> {
    return tx.db.eligibilityAssessment.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.applicationId ? { applicationId: filter.applicationId } : {}),
        ...(filter.outcome ? { recommendedOutcome: filter.outcome } : {}),
      },
      include: {
        application: { include: { household: true } },
        policyVersion: { include: { policy: true } },
      },
      orderBy: [{ assessedAt: 'desc' }],
      take: Math.min(Math.max(filter.limit ?? 100, 1), 200),
    });
  }

  async runEligibilityAssessment(
    tx: TenantTx,
    input: {
      applicationId: string;
      assessmentRef?: string | null;
      assessedBy: string;
      isSynthetic?: boolean;
    },
  ): Promise<EligibilityAssessmentWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: {
        household: { include: { members: true, propertyReference: true } },
        policyVersion: {
          include: {
            policy: true,
            criteria: { orderBy: [{ displayOrder: 'asc' }, { criteriaCode: 'asc' }] },
          },
        },
        incomeDeclarations: true,
        verificationRequests: { include: { results: true } },
        fieldVerifications: true,
      },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    const verResults = app.verificationRequests.flatMap((req) =>
      req.results.map((r) => ({
        providerType: req.providerType,
        outcome: r.outcome,
        providerAvailable: r.providerAvailable,
      })),
    );

    const output = assessHouseholdEligibility({
      applicationRef: app.applicationRef,
      policyCode: app.policyVersion.policy.code,
      policyVersionNumber: app.policyVersion.versionNumber,
      policySnapshotSha256: app.policyVersion.policySnapshotSha256,
      policyIncomeThresholdZar: app.policyVersion.incomeThresholdZar.toFixed(2),
      policyPropertyValueThresholdZar: app.policyVersion.propertyValueThresholdZar
        ? app.policyVersion.propertyValueThresholdZar.toFixed(2)
        : null,
      allowAccountlessHouseholds: app.policyVersion.allowAccountlessHouseholds,
      allowAlternativeEvidence: app.policyVersion.allowAlternativeEvidence,
      hasMunicipalAccount: app.hasMunicipalAccount,
      alternativeEvidenceUsed: app.alternativeEvidenceUsed,
      supportingDocumentCount: stringArray(app.supportingDocumentIds).length,
      propertyMarketValuationZar: app.household.propertyReference?.marketValuationZar
        ? app.household.propertyReference.marketValuationZar.toFixed(2)
        : null,
      isChildHeaded: app.household.isChildHeaded,
      isPensionerHeaded: app.household.isPensionerHeaded,
      isDisabledHeaded: app.household.isDisabledHeaded,
      recordedMemberCount: app.household.members.length,
      memberIncomesZar: app.household.members
        .filter((m) => !m.isMinor || m.declaredMonthlyIncomeZar !== null)
        .map((m) => (m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null)),
      incomeDeclarations: app.incomeDeclarations.map((d) => ({
        sourceType: d.sourceType,
        declaredMonthlyAmountZar: d.declaredMonthlyAmountZar ? d.declaredMonthlyAmountZar.toFixed(2) : null,
        documentVerificationStatus: d.documentVerificationStatus,
      })),
      criteria: app.policyVersion.criteria.map((c) => ({
        criteriaCode: c.criteriaCode,
        category: c.category,
        name: c.name,
        isMandatory: c.isMandatory,
        allowAlternativeEvidence: c.allowAlternativeEvidence,
      })),
      verificationResults: verResults,
      fieldVerifications: app.fieldVerifications.map((f) => ({
        status: f.status,
        residencyConfirmed: f.residencyConfirmed,
        dwellingConfirmed: f.dwellingConfirmed,
      })),
    });

    const ref = (input.assessmentRef?.trim() || `ELIG-${app.applicationRef}`).toUpperCase();
    const existing = await tx.db.eligibilityAssessment.findUnique({
      where: { municipalityId_assessmentRef: { municipalityId: tx.tenantId, assessmentRef: ref } },
    });

    const data = {
      policySnapshotSha256: output.policySnapshotSha256,
      assessmentSnapshotSha256: output.assessmentSnapshotSha256,
      totalAssessedMonthlyIncomeZar:
        output.totalAssessedMonthlyIncomeZar !== null
          ? new Prisma.Decimal(output.totalAssessedMonthlyIncomeZar)
          : null,
      policyIncomeThresholdZar: new Prisma.Decimal(output.policyIncomeThresholdZar),
      propertyMarketValuationZar:
        output.propertyMarketValuationZar !== null
          ? new Prisma.Decimal(output.propertyMarketValuationZar)
          : null,
      policyPropertyValueThresholdZar:
        output.policyPropertyValueThresholdZar !== null
          ? new Prisma.Decimal(output.policyPropertyValueThresholdZar)
          : null,
      hasMissingIncomeData: output.hasMissingIncomeData,
      hasUnavailableExternalVerification: output.hasUnavailableExternalVerification,
      criteriaResultsJson: output.criteriaResults as unknown as Prisma.InputJsonValue,
      recommendedOutcome: output.recommendedOutcome,
      summaryReason: output.summaryReason,
      requiresAuthorisedReview: true,
      indicatorOnly: true,
      assessedBy: input.assessedBy.trim(),
      assessedAt: new Date(),
    };

    // Never auto-decline! Move eligible/in-progress states to eligibility_assessment (or keep additional_info_requested)
    if (
      app.status === 'submitted' ||
      app.status === 'document_verification' ||
      app.status === 'household_assessment'
    ) {
      await tx.db.indigentApplication.update({
        where: { id: app.id },
        data: {
          status:
            output.recommendedOutcome === 'insufficient_information'
              ? 'additional_info_requested'
              : 'eligibility_assessment',
          version: { increment: 1 },
        },
      });
    }

    if (existing) {
      return tx.db.eligibilityAssessment.update({
        where: { id: existing.id },
        data: {
          ...data,
          // Reset prior review if re-assessed
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          version: { increment: 1 },
        },
        include: {
          application: { include: { household: true } },
          policyVersion: { include: { policy: true } },
        },
      });
    }

    return tx.db.eligibilityAssessment.create({
      data: {
        municipalityId: tx.tenantId,
        applicationId: app.id,
        policyVersionId: app.policyVersionId,
        assessmentRef: ref,
        ...data,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
      include: {
        application: { include: { household: true } },
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async reviewEligibilityAssessment(
    tx: TenantTx,
    input: {
      assessmentId: string;
      expectedVersion: number;
      reviewedBy: string;
      reviewNote: string;
    },
  ): Promise<EligibilityAssessmentWithRelations> {
    const existing = await tx.db.eligibilityAssessment.findFirst({
      where: { municipalityId: tx.tenantId, id: input.assessmentId },
      include: { application: true },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Eligibility assessment '${input.assessmentId}' was not found in this tenant.`,
      );
    }

    const sod = validateEligibilityReviewSod(existing.assessedBy, input.reviewedBy);
    if (!sod.ok) {
      throw new IndigentAssessmentSodError(sod.message);
    }

    try {
      const updated = await tx.db.eligibilityAssessment.updateMany({
        where: {
          municipalityId: tx.tenantId,
          id: existing.id,
          version: input.expectedVersion,
        },
        data: {
          reviewedBy: input.reviewedBy.trim(),
          reviewedAt: new Date(),
          reviewNote: input.reviewNote.trim(),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new IndigentConcurrencyError(
          `Concurrent update detected on eligibility assessment '${existing.assessmentRef}'.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('elig_assess_sod_chk')) {
        throw new IndigentAssessmentSodError(
          'Database Segregation of Duties constraint blocked self-review of eligibility assessment.',
        );
      }
      throw err;
    }

    if (
      existing.application.status === 'eligibility_assessment' ||
      existing.application.status === 'field_verification'
    ) {
      await tx.db.indigentApplication.update({
        where: { id: existing.applicationId },
        data: { status: 'pending_review', version: { increment: 1 } },
      });
    }

    const refreshed = await tx.db.eligibilityAssessment.findFirst({
      where: { municipalityId: tx.tenantId, id: existing.id },
      include: {
        application: { include: { household: true } },
        policyVersion: { include: { policy: true } },
      },
    });
    if (!refreshed) {
      throw new IndigentEntityNotFoundError(
        `Eligibility assessment '${existing.id}' disappeared after review.`,
      );
    }
    return refreshed;
  }

  async listVerificationRequests(
    tx: TenantTx,
    filter: {
      applicationId?: string | null;
      providerType?: VerificationProviderType | null;
      status?: VerificationRequestStatus | null;
      limit?: number;
    },
  ): Promise<VerificationRequestWithRelations[]> {
    return tx.db.verificationRequest.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.applicationId ? { applicationId: filter.applicationId } : {}),
        ...(filter.providerType ? { providerType: filter.providerType } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      },
      include: {
        application: true,
        subjectMember: true,
        results: { orderBy: [{ receivedAt: 'desc' }] },
      },
      orderBy: [{ requestedAt: 'desc' }],
      take: Math.min(Math.max(filter.limit ?? 100, 1), 200),
    });
  }

  async requestExternalVerification(
    tx: TenantTx,
    input: RequestExternalVerificationRepoInput,
  ): Promise<VerificationRequestWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: {
        household: { include: { members: true, propertyReference: true } },
      },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    const member = input.subjectMemberId
      ? (app.household.members.find((m) => m.id === input.subjectMemberId) ?? null)
      : (app.household.members.find((m) => m.isPrimaryApplicant) ?? app.household.members[0] ?? null);

    if (input.subjectMemberId && !member) {
      throw new IndigentEntityNotFoundError(
        `Household member '${input.subjectMemberId}' was not found in household '${app.household.householdRef}'.`,
      );
    }

    const ref = input.requestRef.trim().toUpperCase();
    const existing = await tx.db.verificationRequest.findUnique({
      where: { municipalityId_requestRef: { municipalityId: tx.tenantId, requestRef: ref } },
      include: { application: true, subjectMember: true, results: true },
    });
    if (existing) {
      return existing;
    }

    // Never store raw PII/SA IDs in verification requests: strictly masked reference
    const subjectRefMasked = member
      ? `${member.memberRef} (${maskPersonalName(member.fullNameDisplay)})`
      : app.household.householdRef;

    const adapterOut = runSimulatedExternalVerification({
      providerType: input.providerType,
      subjectRefMasked,
      idLastFour: member?.idLastFour ?? null,
      idType: member?.idType ?? 'other',
      declaredMonthlyIncomeZar: member?.declaredMonthlyIncomeZar
        ? member.declaredMonthlyIncomeZar.toFixed(2)
        : null,
      propertyMarketValuationZar: app.household.propertyReference?.marketValuationZar
        ? app.household.propertyReference.marketValuationZar.toFixed(2)
        : null,
      receivesSocialGrant: member?.receivesSocialGrant ?? false,
      simulateUnavailable: input.simulateUnavailable ?? false,
      simulateDiscrepancy: input.simulateDiscrepancy ?? false,
    });

    const req = await tx.db.verificationRequest.create({
      data: {
        municipalityId: tx.tenantId,
        applicationId: app.id,
        subjectMemberId: member?.id ?? null,
        requestRef: ref,
        providerType: input.providerType,
        subjectRefMasked,
        authorisationBasis: input.authorisationBasis.trim(),
        isSimulatedAdapter: adapterOut.isSimulatedAdapter,
        status: adapterOut.requestStatus,
        requestedBy: input.requestedBy.trim(),
        completedAt: new Date(),
        correlationId: input.correlationId,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
    });

    await tx.db.verificationResult.create({
      data: {
        municipalityId: tx.tenantId,
        verificationRequestId: req.id,
        outcome: adapterOut.outcome,
        providerAvailable: adapterOut.providerAvailable,
        autoRejectionProhibited: true,
        summaryMessage: adapterOut.summaryMessage,
        evidencePayloadJson: adapterOut.evidencePayload as Prisma.InputJsonValue,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
    });

    const loaded = await tx.db.verificationRequest.findFirst({
      where: { municipalityId: tx.tenantId, id: req.id },
      include: {
        application: true,
        subjectMember: true,
        results: { orderBy: [{ receivedAt: 'desc' }] },
      },
    });
    if (!loaded) {
      throw new IndigentEntityNotFoundError(`Verification request '${req.id}' missing after create.`);
    }
    return loaded;
  }

  async listFieldVerifications(
    tx: TenantTx,
    filter: {
      applicationId?: string | null;
      status?: FieldVerificationStatus | null;
      wardCode?: string | null;
      limit?: number;
    },
  ): Promise<FieldVerificationWithRelations[]> {
    return tx.db.fieldVerification.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.applicationId ? { applicationId: filter.applicationId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.wardCode ? { wardCode: filter.wardCode } : {}),
      },
      include: { application: true, household: true },
      orderBy: [{ scheduledDate: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(Math.max(filter.limit ?? 100, 1), 200),
    });
  }

  async scheduleFieldVerification(
    tx: TenantTx,
    input: ScheduleFieldVerificationRepoInput,
  ): Promise<FieldVerificationWithRelations> {
    const app = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: { household: true },
    });
    if (!app) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    const ref = input.visitRef.trim().toUpperCase();
    const existing = await tx.db.fieldVerification.findUnique({
      where: { municipalityId_visitRef: { municipalityId: tx.tenantId, visitRef: ref } },
      include: { application: true, household: true },
    });
    if (existing) {
      return existing;
    }

    return tx.db.fieldVerification.create({
      data: {
        municipalityId: tx.tenantId,
        applicationId: app.id,
        householdId: app.householdId,
        visitRef: ref,
        assignedOfficer: input.assignedOfficer.trim(),
        scheduledDate: new Date(`${input.scheduledDate}T00:00:00.000Z`),
        wardCode: input.wardCode?.trim() || app.household.wardCode,
        status: 'scheduled',
        fieldNotes: input.fieldNotes?.trim() ?? null,
        isSynthetic: input.isSynthetic ?? app.isSynthetic,
      },
      include: { application: true, household: true },
    });
  }

  async completeFieldVerification(
    tx: TenantTx,
    input: CompleteFieldVerificationRepoInput,
  ): Promise<FieldVerificationWithRelations> {
    const existing = await tx.db.fieldVerification.findFirst({
      where: { municipalityId: tx.tenantId, id: input.fieldVerificationId },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Field verification '${input.fieldVerificationId}' was not found in this tenant.`,
      );
    }
    if (existing.status === 'cancelled') {
      throw new IndigentInvalidStateError(
        `Field verification '${existing.visitRef}' is cancelled and cannot be completed.`,
      );
    }

    const evidenceIds = input.evidenceDocumentIds ?? [];
    for (const docId of evidenceIds) {
      const doc = await tx.db.document.findFirst({
        where: { municipalityId: tx.tenantId, id: docId, deletedAt: null },
      });
      if (!doc) {
        throw new IndigentEntityNotFoundError(
          `Field verification evidence document '${docId}' was not found in this tenant.`,
        );
      }
    }

    const updated = await tx.db.fieldVerification.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: existing.id,
        version: input.expectedVersion,
      },
      data: {
        status: input.status,
        visitedAt: input.visitedAt ? new Date(input.visitedAt) : new Date(),
        latitude:
          input.latitude !== null && input.latitude !== undefined
            ? new Prisma.Decimal(input.latitude.toFixed(6))
            : existing.latitude,
        longitude:
          input.longitude !== null && input.longitude !== undefined
            ? new Prisma.Decimal(input.longitude.toFixed(6))
            : existing.longitude,
        residencyConfirmed: input.residencyConfirmed ?? existing.residencyConfirmed,
        dwellingConfirmed: input.dwellingConfirmed ?? existing.dwellingConfirmed,
        householdCompositionConfirmed:
          input.householdCompositionConfirmed ?? existing.householdCompositionConfirmed,
        evidenceDocumentIds:
          evidenceIds.length > 0 ? evidenceIds : (existing.evidenceDocumentIds as Prisma.InputJsonValue),
        fieldNotes: input.fieldNotes?.trim() ?? existing.fieldNotes,
        completedBy: input.completedBy.trim(),
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) {
      throw new IndigentConcurrencyError(
        `Concurrent update detected on field verification '${existing.visitRef}'.`,
      );
    }

    const refreshed = await tx.db.fieldVerification.findFirst({
      where: { municipalityId: tx.tenantId, id: existing.id },
      include: { application: true, household: true },
    });
    if (!refreshed) {
      throw new IndigentEntityNotFoundError(`Field verification '${existing.id}' disappeared after update.`);
    }
    return refreshed;
  }

  /**
   * Idempotently seeds Sprint 8 income declarations, simulated external verification requests/results
   * (including Scenario #16 `provider_unavailable` on APP-<METRO>-2026-7002), field verifications,
   * socioeconomic profiles, and eligibility assessments for every seeded Sprint 7 application.
   */
  async importSyntheticIndigentSprint8(
    tx: TenantTx,
    dataset: SyntheticIndigentSprint8Dataset,
    actorSubject: string,
  ): Promise<SyntheticIndigentSprint8ImportSummary> {
    const apps = await tx.db.indigentApplication.findMany({
      where: { municipalityId: tx.tenantId },
      include: { household: { include: { members: true } } },
    });
    const appByRef = new Map(apps.map((a) => [a.applicationRef, a]));

    let incomeDeclarationsImported = 0;
    for (const seed of dataset.incomeDeclarations) {
      const app = appByRef.get(seed.applicationRef);
      if (!app) continue;
      const member = seed.memberRef
        ? (app.household.members.find((m) => m.memberRef === seed.memberRef) ?? null)
        : null;
      await this.recordIncomeDeclaration(tx, {
        applicationId: app.id,
        householdMemberId: member?.id ?? null,
        declarationRef: seed.declarationRef,
        sourceType: seed.sourceType,
        declaredMonthlyAmountZar: seed.declaredMonthlyAmountZar,
        documentVerificationStatus: seed.documentVerificationStatus,
        notes: seed.notes,
        recordedBy: actorSubject,
        isSynthetic: true,
      });
      incomeDeclarationsImported += 1;
    }

    let verificationRequestsImported = 0;
    for (const vSeed of dataset.verificationRequests) {
      const app = appByRef.get(vSeed.applicationRef);
      if (!app) continue;
      const member = vSeed.memberRef
        ? (app.household.members.find((m) => m.memberRef === vSeed.memberRef) ?? null)
        : null;
      await this.requestExternalVerification(tx, {
        applicationId: app.id,
        subjectMemberId: member?.id ?? null,
        requestRef: vSeed.requestRef,
        providerType: vSeed.providerType,
        authorisationBasis: vSeed.authorisationBasis,
        simulateUnavailable: vSeed.simulateUnavailable ?? false,
        simulateDiscrepancy: vSeed.simulateDiscrepancy ?? false,
        requestedBy: actorSubject,
        correlationId: `seed-s8-${vSeed.requestRef.toLowerCase()}`,
        isSynthetic: true,
      });
      verificationRequestsImported += 1;
    }

    let fieldVerificationsImported = 0;
    for (const fSeed of dataset.fieldVerifications) {
      const app = appByRef.get(fSeed.applicationRef);
      if (!app) continue;
      const fv = await this.scheduleFieldVerification(tx, {
        applicationId: app.id,
        visitRef: fSeed.visitRef,
        assignedOfficer: fSeed.assignedOfficer,
        scheduledDate: fSeed.scheduledDate,
        wardCode: fSeed.wardCode,
        fieldNotes: fSeed.fieldNotes,
        isSynthetic: true,
      });
      if (fSeed.status !== 'scheduled' && fv.status === 'scheduled') {
        await this.completeFieldVerification(tx, {
          fieldVerificationId: fv.id,
          expectedVersion: fv.version,
          status: fSeed.status,
          visitedAt: fSeed.visitedAt,
          latitude: fSeed.latitude,
          longitude: fSeed.longitude,
          residencyConfirmed: fSeed.residencyConfirmed,
          dwellingConfirmed: fSeed.dwellingConfirmed,
          householdCompositionConfirmed: fSeed.householdCompositionConfirmed,
          fieldNotes: fSeed.fieldNotes,
          completedBy: fSeed.assignedOfficer,
        });
      }
      fieldVerificationsImported += 1;
    }

    let socioeconomicAssessmentsComputed = 0;
    let eligibilityAssessmentsComputed = 0;
    for (const app of apps) {
      await this.runSocioeconomicAssessment(tx, {
        applicationId: app.id,
        assessmentRef: `SOC-${app.applicationRef}`,
        assessedBy: actorSubject,
        isSynthetic: true,
      });
      socioeconomicAssessmentsComputed += 1;

      await this.runEligibilityAssessment(tx, {
        applicationId: app.id,
        assessmentRef: `ELIG-${app.applicationRef}`,
        assessedBy: actorSubject,
        isSynthetic: true,
      });
      eligibilityAssessmentsComputed += 1;
    }

    return {
      metroCode: dataset.metroCode,
      incomeDeclarationsImported,
      verificationRequestsImported,
      fieldVerificationsImported,
      socioeconomicAssessmentsComputed,
      eligibilityAssessmentsComputed,
      asOf: dataset.asOf,
    };
  }
}
