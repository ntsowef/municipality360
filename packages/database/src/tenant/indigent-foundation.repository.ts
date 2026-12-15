import {
  computePolicySnapshotHash,
  extractIdLastFour,
  hashIdentityNumber,
  summariseHouseholdComposition,
  validateApplicationSubmission,
  validatePolicyApproval,
  validatePolicyVersionWindow,
  type EligibilityCriteriaInput,
  type SyntheticIndigentSprint7Dataset,
} from '@m360/indigent-engine';

import {
  Prisma,
  type AccountAssociationMode,
  type ApplicationChannel,
  type DwellingType,
  type EligibilityCriteria,
  type Household,
  type HouseholdMember,
  type HouseholdMemberRelationship,
  type HouseholdStatus,
  type IdentityDocumentType,
  type IndigentApplication,
  type IndigentApplicationStatus,
  type IndigentDeploymentMode,
  type IndigentPolicy,
  type IndigentPolicyVersion,
  type MemberEmploymentStatus,
} from '../generated/tenant-prisma/client.js';
import type { TenantTx } from './tenant-context.js';

export class IndigentEntityNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentEntityNotFoundError';
  }
}

export class IndigentPolicyOverlapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentPolicyOverlapError';
  }
}

export class IndigentPolicySodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentPolicySodError';
  }
}

export class IndigentPolicyC9Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentPolicyC9Error';
  }
}

export class IndigentInvalidStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentInvalidStateError';
  }
}

export class IndigentConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentConcurrencyError';
  }
}

export type IndigentPolicyVersionWithRelations = IndigentPolicyVersion & {
  policy: IndigentPolicy;
  criteria: EligibilityCriteria[];
  _count: { applications: number };
};

export type IndigentPolicyWithVersions = IndigentPolicy & {
  versions: (IndigentPolicyVersion & {
    criteria: EligibilityCriteria[];
    _count: { applications: number };
  })[];
};

export type HouseholdWithRelations = Household & {
  members: HouseholdMember[];
  _count: { applications: number };
};

export type IndigentApplicationWithRelations = IndigentApplication & {
  household: Household & { members: HouseholdMember[] };
  applicantMember: HouseholdMember | null;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export interface IndigentOverviewSummary {
  totalPolicies: number;
  approvedPolicyVersions: number;
  draftPolicyVersions: number;
  inReviewPolicyVersions: number;
  totalHouseholds: number;
  accountlessHouseholds: number;
  childHeadedHouseholds: number;
  pensionerHeadedHouseholds: number;
  disabledHeadedHouseholds: number;
  totalHouseholdMembers: number;
  totalApplications: number;
  draftApplications: number;
  submittedApplications: number;
  documentVerificationApplications: number;
  additionalInfoRequestedApplications: number;
  accountlessApplications: number;
  alternativeEvidenceApplications: number;
  usesDemonstrationPolicies: boolean;
  hasSyntheticData: boolean;
}

export interface CreateIndigentPolicyRepoInput {
  code: string;
  name: string;
  deploymentMode: IndigentDeploymentMode;
  description?: string | null;
  initialVersionTitle: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  incomeThresholdZar: string;
  propertyValueThresholdZar?: string | null;
  registrationValidityMonths?: number;
  renewalNoticeDays?: number;
  appealWindowDays?: number;
  allowAccountlessHouseholds?: boolean;
  allowAlternativeEvidence?: boolean;
  requiredDocumentTypes?: string[];
  alternativeEvidenceTypes?: string[];
  councilResolutionRef?: string | null;
  isDemonstrationPolicy?: boolean;
  criteria: EligibilityCriteriaInput[];
  createdBy: string;
  isSynthetic?: boolean;
}

export interface CreateIndigentPolicyVersionRepoInput {
  indigentPolicyId: string;
  title: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  incomeThresholdZar: string;
  propertyValueThresholdZar?: string | null;
  registrationValidityMonths?: number;
  renewalNoticeDays?: number;
  appealWindowDays?: number;
  allowAccountlessHouseholds?: boolean;
  allowAlternativeEvidence?: boolean;
  requiredDocumentTypes?: string[];
  alternativeEvidenceTypes?: string[];
  councilResolutionRef?: string | null;
  isDemonstrationPolicy?: boolean;
  criteria: EligibilityCriteriaInput[];
  createdBy: string;
  isSynthetic?: boolean;
}

export interface ApproveIndigentPolicyVersionRepoInput {
  policyVersionId: string;
  expectedRowVersion: number;
  approvedBy: string;
  councilResolutionRef?: string | null;
  approvalNotes?: string | null;
}

export interface UpsertHouseholdRepoInput {
  householdRef: string;
  primaryAddressDisplay: string;
  suburb?: string | null;
  wardCode: string;
  geoAreaId?: string | null;
  propertyReferenceId?: string | null;
  customerAccountId?: string | null;
  accountAssociationMode: AccountAssociationMode;
  dwellingType: DwellingType;
  isChildHeaded?: boolean;
  isPensionerHeaded?: boolean;
  isDisabledHeaded?: boolean;
  declaredHouseholdSize: number;
  status?: HouseholdStatus;
  isSynthetic?: boolean;
}

export interface UpsertHouseholdMemberRepoInput {
  householdId: string;
  memberRef: string;
  relationshipToHead: HouseholdMemberRelationship;
  fullNameDisplay: string;
  idType: IdentityDocumentType;
  rawIdNumber?: string | null;
  idLastFour?: string | null;
  birthYear?: number | null;
  isMinor?: boolean;
  isPensioner?: boolean;
  isDisabled?: boolean;
  isPrimaryApplicant?: boolean;
  employmentStatus: MemberEmploymentStatus;
  declaredMonthlyIncomeZar?: string | null;
  receivesSocialGrant?: boolean;
  isSynthetic?: boolean;
}

export interface CreateIndigentApplicationRepoInput {
  applicationRef: string;
  householdId: string;
  policyVersionId?: string | null;
  applicantMemberId?: string | null;
  channel: ApplicationChannel;
  assistedByOfficer?: string | null;
  hasMunicipalAccount: boolean;
  municipalAccountRef?: string | null;
  supportingDocumentIds?: string[];
  alternativeEvidenceUsed?: boolean;
  alternativeEvidenceNote?: string | null;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface SyntheticIndigentSprint7ImportSummary {
  metroCode: string;
  policiesImported: number;
  policyVersionsImported: number;
  criteriaImported: number;
  householdsImported: number;
  membersImported: number;
  applicationsImported: number;
  asOf: string;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildPolicySnapshotJson(
  policyCode: string,
  version: IndigentPolicyVersion,
  criteria: EligibilityCriteria[],
): Prisma.InputJsonValue {
  return {
    policyCode,
    policyVersionId: version.id,
    versionNumber: version.versionNumber,
    title: version.title,
    effectiveFrom: toIsoDate(version.effectiveFrom),
    effectiveTo: version.effectiveTo ? toIsoDate(version.effectiveTo) : null,
    incomeThresholdZar: version.incomeThresholdZar.toFixed(2),
    propertyValueThresholdZar: version.propertyValueThresholdZar
      ? version.propertyValueThresholdZar.toFixed(2)
      : null,
    registrationValidityMonths: version.registrationValidityMonths,
    renewalNoticeDays: version.renewalNoticeDays,
    appealWindowDays: version.appealWindowDays,
    allowAccountlessHouseholds: version.allowAccountlessHouseholds,
    allowAlternativeEvidence: version.allowAlternativeEvidence,
    councilResolutionRef: version.councilResolutionRef,
    isDemonstrationPolicy: version.isDemonstrationPolicy,
    policySnapshotSha256: version.policySnapshotSha256,
    criteriaCount: criteria.length,
  };
}

/**
 * Tenant-scoped repository for Phase 4C — Sprint 7 M360 Indigent Management:
 * Versioned Indigent Policies & Criteria (with PostgreSQL `btree_gist` non-overlap, DB SoD & C9),
 * POPIA-protected Households & Members (supporting accountless/informal residents), and
 * Multi-Channel Policy-Pinned Indigent Applications.
 *
 * Strictly `TenantTx`-only with sequential awaits and forced PostgreSQL RLS.
 */
export class IndigentFoundationRepository {
  async getOverview(tx: TenantTx): Promise<IndigentOverviewSummary> {
    const totalPolicies = await tx.db.indigentPolicy.count({ where: { municipalityId: tx.tenantId } });
    const approvedPolicyVersions = await tx.db.indigentPolicyVersion.count({
      where: { municipalityId: tx.tenantId, status: 'approved' },
    });
    const draftPolicyVersions = await tx.db.indigentPolicyVersion.count({
      where: { municipalityId: tx.tenantId, status: 'draft' },
    });
    const inReviewPolicyVersions = await tx.db.indigentPolicyVersion.count({
      where: { municipalityId: tx.tenantId, status: 'in_review' },
    });
    const demoPoliciesCount = await tx.db.indigentPolicyVersion.count({
      where: { municipalityId: tx.tenantId, isDemonstrationPolicy: true },
    });

    const totalHouseholds = await tx.db.household.count({ where: { municipalityId: tx.tenantId } });
    const accountlessHouseholds = await tx.db.household.count({
      where: { municipalityId: tx.tenantId, accountAssociationMode: { not: 'direct_municipal_account' } },
    });
    const childHeadedHouseholds = await tx.db.household.count({
      where: { municipalityId: tx.tenantId, isChildHeaded: true },
    });
    const pensionerHeadedHouseholds = await tx.db.household.count({
      where: { municipalityId: tx.tenantId, isPensionerHeaded: true },
    });
    const disabledHeadedHouseholds = await tx.db.household.count({
      where: { municipalityId: tx.tenantId, isDisabledHeaded: true },
    });
    const totalHouseholdMembers = await tx.db.householdMember.count({
      where: { municipalityId: tx.tenantId },
    });

    const totalApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId },
    });
    const draftApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, status: 'draft' },
    });
    const submittedApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, status: 'submitted' },
    });
    const documentVerificationApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, status: 'document_verification' },
    });
    const additionalInfoRequestedApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, status: 'additional_info_requested' },
    });
    const accountlessApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, hasMunicipalAccount: false },
    });
    const alternativeEvidenceApplications = await tx.db.indigentApplication.count({
      where: { municipalityId: tx.tenantId, alternativeEvidenceUsed: true },
    });

    const synthPolicies = await tx.db.indigentPolicy.count({
      where: { municipalityId: tx.tenantId, isSynthetic: true },
    });
    const synthHouseholds = await tx.db.household.count({
      where: { municipalityId: tx.tenantId, isSynthetic: true },
    });

    return {
      totalPolicies,
      approvedPolicyVersions,
      draftPolicyVersions,
      inReviewPolicyVersions,
      totalHouseholds,
      accountlessHouseholds,
      childHeadedHouseholds,
      pensionerHeadedHouseholds,
      disabledHeadedHouseholds,
      totalHouseholdMembers,
      totalApplications,
      draftApplications,
      submittedApplications,
      documentVerificationApplications,
      additionalInfoRequestedApplications,
      accountlessApplications,
      alternativeEvidenceApplications,
      usesDemonstrationPolicies: demoPoliciesCount > 0,
      hasSyntheticData: synthPolicies > 0 || synthHouseholds > 0,
    };
  }

  async listPolicies(
    tx: TenantTx,
    options: { deploymentMode?: IndigentDeploymentMode | null; activeOnly?: boolean } = {},
  ): Promise<IndigentPolicyWithVersions[]> {
    return tx.db.indigentPolicy.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.deploymentMode ? { deploymentMode: options.deploymentMode } : {}),
        ...(options.activeOnly ? { isActive: true } : {}),
      },
      include: {
        versions: {
          include: {
            criteria: { orderBy: [{ displayOrder: 'asc' }, { criteriaCode: 'asc' }] },
            _count: { select: { applications: true } },
          },
          orderBy: [{ versionNumber: 'desc' }],
        },
      },
      orderBy: [{ code: 'asc' }],
    });
  }

  async getPolicyVersionById(
    tx: TenantTx,
    policyVersionId: string,
  ): Promise<IndigentPolicyVersionWithRelations | null> {
    return tx.db.indigentPolicyVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: policyVersionId },
      include: {
        policy: true,
        criteria: { orderBy: [{ displayOrder: 'asc' }, { criteriaCode: 'asc' }] },
        _count: { select: { applications: true } },
      },
    });
  }

  async createPolicy(
    tx: TenantTx,
    input: CreateIndigentPolicyRepoInput,
  ): Promise<IndigentPolicyWithVersions> {
    const isDemo = input.isDemonstrationPolicy ?? true;
    const resolutionRef = input.councilResolutionRef?.trim() || null;
    if (!isDemo && (!resolutionRef || resolutionRef.length < 3)) {
      throw new IndigentPolicyC9Error(
        'Non-demonstration indigent policies require a cited councilResolutionRef (AGENTS.md C9).',
      );
    }

    const windowCheck = validatePolicyVersionWindow(
      { effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null },
      [],
    );
    if (!windowCheck.valid) {
      throw new IndigentPolicyOverlapError(windowCheck.message);
    }

    const code = input.code.trim().toUpperCase();
    const existing = await tx.db.indigentPolicy.findFirst({
      where: { municipalityId: tx.tenantId, code },
      select: { id: true },
    });
    if (existing) {
      throw new IndigentPolicyOverlapError(`Indigent policy code '${code}' already exists in this tenant.`);
    }

    const requiredDocs = input.requiredDocumentTypes ?? [];
    const altEvidence = input.alternativeEvidenceTypes ?? [];
    const snapshotHash = computePolicySnapshotHash({
      policyCode: code,
      versionNumber: 1,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      incomeThresholdZar: input.incomeThresholdZar,
      propertyValueThresholdZar: input.propertyValueThresholdZar ?? null,
      registrationValidityMonths: input.registrationValidityMonths ?? 12,
      renewalNoticeDays: input.renewalNoticeDays ?? 60,
      appealWindowDays: input.appealWindowDays ?? 30,
      allowAccountlessHouseholds: input.allowAccountlessHouseholds ?? true,
      allowAlternativeEvidence: input.allowAlternativeEvidence ?? true,
      requiredDocumentTypes: requiredDocs,
      alternativeEvidenceTypes: altEvidence,
      councilResolutionRef: resolutionRef,
      isDemonstrationPolicy: isDemo,
      criteria: input.criteria,
    });

    const policy = await tx.db.indigentPolicy.create({
      data: {
        municipalityId: tx.tenantId,
        code,
        name: input.name.trim(),
        deploymentMode: input.deploymentMode,
        description: input.description?.trim() ?? null,
        isActive: true,
        isSynthetic: input.isSynthetic ?? false,
        createdBy: input.createdBy.trim(),
      },
    });

    const ver = await tx.db.indigentPolicyVersion.create({
      data: {
        municipalityId: tx.tenantId,
        indigentPolicyId: policy.id,
        versionNumber: 1,
        title: input.initialVersionTitle.trim(),
        status: 'draft',
        effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
        effectiveTo: input.effectiveTo ? new Date(`${input.effectiveTo}T00:00:00.000Z`) : null,
        incomeThresholdZar: new Prisma.Decimal(input.incomeThresholdZar),
        propertyValueThresholdZar: input.propertyValueThresholdZar
          ? new Prisma.Decimal(input.propertyValueThresholdZar)
          : null,
        registrationValidityMonths: input.registrationValidityMonths ?? 12,
        renewalNoticeDays: input.renewalNoticeDays ?? 60,
        appealWindowDays: input.appealWindowDays ?? 30,
        allowAccountlessHouseholds: input.allowAccountlessHouseholds ?? true,
        allowAlternativeEvidence: input.allowAlternativeEvidence ?? true,
        requiredDocumentTypes: requiredDocs,
        alternativeEvidenceTypes: altEvidence,
        councilResolutionRef: resolutionRef,
        isDemonstrationPolicy: isDemo,
        policySnapshotSha256: snapshotHash,
        createdBy: input.createdBy.trim(),
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    for (const c of input.criteria) {
      await tx.db.eligibilityCriteria.create({
        data: {
          municipalityId: tx.tenantId,
          policyVersionId: ver.id,
          criteriaCode: c.criteriaCode.trim().toUpperCase(),
          category: c.category,
          name: c.name.trim(),
          description: c.description?.trim() ?? null,
          ruleDefinitionJson: c.ruleDefinitionJson as Prisma.InputJsonValue,
          isMandatory: c.isMandatory,
          allowAlternativeEvidence: c.allowAlternativeEvidence,
          displayOrder: c.displayOrder,
          isSynthetic: input.isSynthetic ?? false,
        },
      });
    }

    const full = await tx.db.indigentPolicy.findFirst({
      where: { municipalityId: tx.tenantId, id: policy.id },
      include: {
        versions: {
          include: {
            criteria: { orderBy: [{ displayOrder: 'asc' }, { criteriaCode: 'asc' }] },
            _count: { select: { applications: true } },
          },
          orderBy: [{ versionNumber: 'desc' }],
        },
      },
    });
    if (!full) {
      throw new IndigentEntityNotFoundError(`Indigent policy '${policy.id}' not found after creation.`);
    }
    return full;
  }

  async createPolicyVersion(
    tx: TenantTx,
    input: CreateIndigentPolicyVersionRepoInput,
  ): Promise<IndigentPolicyVersionWithRelations> {
    const policy = await tx.db.indigentPolicy.findFirst({
      where: { municipalityId: tx.tenantId, id: input.indigentPolicyId },
      include: { versions: { orderBy: [{ versionNumber: 'desc' }] } },
    });
    if (!policy) {
      throw new IndigentEntityNotFoundError(
        `Indigent policy '${input.indigentPolicyId}' was not found in this tenant.`,
      );
    }

    const isDemo = input.isDemonstrationPolicy ?? true;
    const resolutionRef = input.councilResolutionRef?.trim() || null;
    if (!isDemo && (!resolutionRef || resolutionRef.length < 3)) {
      throw new IndigentPolicyC9Error(
        'Non-demonstration indigent policies require a cited councilResolutionRef (AGENTS.md C9).',
      );
    }

    const windowCheck = validatePolicyVersionWindow(
      { effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null },
      [],
    );
    if (!windowCheck.valid) {
      throw new IndigentPolicyOverlapError(windowCheck.message);
    }

    const nextNumber = (policy.versions[0]?.versionNumber ?? 0) + 1;
    const requiredDocs = input.requiredDocumentTypes ?? [];
    const altEvidence = input.alternativeEvidenceTypes ?? [];
    const snapshotHash = computePolicySnapshotHash({
      policyCode: policy.code,
      versionNumber: nextNumber,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      incomeThresholdZar: input.incomeThresholdZar,
      propertyValueThresholdZar: input.propertyValueThresholdZar ?? null,
      registrationValidityMonths: input.registrationValidityMonths ?? 12,
      renewalNoticeDays: input.renewalNoticeDays ?? 60,
      appealWindowDays: input.appealWindowDays ?? 30,
      allowAccountlessHouseholds: input.allowAccountlessHouseholds ?? true,
      allowAlternativeEvidence: input.allowAlternativeEvidence ?? true,
      requiredDocumentTypes: requiredDocs,
      alternativeEvidenceTypes: altEvidence,
      councilResolutionRef: resolutionRef,
      isDemonstrationPolicy: isDemo,
      criteria: input.criteria,
    });

    const ver = await tx.db.indigentPolicyVersion.create({
      data: {
        municipalityId: tx.tenantId,
        indigentPolicyId: policy.id,
        versionNumber: nextNumber,
        title: input.title.trim(),
        status: 'draft',
        effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
        effectiveTo: input.effectiveTo ? new Date(`${input.effectiveTo}T00:00:00.000Z`) : null,
        incomeThresholdZar: new Prisma.Decimal(input.incomeThresholdZar),
        propertyValueThresholdZar: input.propertyValueThresholdZar
          ? new Prisma.Decimal(input.propertyValueThresholdZar)
          : null,
        registrationValidityMonths: input.registrationValidityMonths ?? 12,
        renewalNoticeDays: input.renewalNoticeDays ?? 60,
        appealWindowDays: input.appealWindowDays ?? 30,
        allowAccountlessHouseholds: input.allowAccountlessHouseholds ?? true,
        allowAlternativeEvidence: input.allowAlternativeEvidence ?? true,
        requiredDocumentTypes: requiredDocs,
        alternativeEvidenceTypes: altEvidence,
        councilResolutionRef: resolutionRef,
        isDemonstrationPolicy: isDemo,
        policySnapshotSha256: snapshotHash,
        createdBy: input.createdBy.trim(),
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    for (const c of input.criteria) {
      await tx.db.eligibilityCriteria.create({
        data: {
          municipalityId: tx.tenantId,
          policyVersionId: ver.id,
          criteriaCode: c.criteriaCode.trim().toUpperCase(),
          category: c.category,
          name: c.name.trim(),
          description: c.description?.trim() ?? null,
          ruleDefinitionJson: c.ruleDefinitionJson as Prisma.InputJsonValue,
          isMandatory: c.isMandatory,
          allowAlternativeEvidence: c.allowAlternativeEvidence,
          displayOrder: c.displayOrder,
          isSynthetic: input.isSynthetic ?? false,
        },
      });
    }

    const full = await this.getPolicyVersionById(tx, ver.id);
    if (!full) {
      throw new IndigentEntityNotFoundError(`Indigent policy version '${ver.id}' not found after create.`);
    }
    return full;
  }

  async submitPolicyVersion(
    tx: TenantTx,
    policyVersionId: string,
    submittedBy: string,
  ): Promise<IndigentPolicyVersionWithRelations> {
    const existing = await this.getPolicyVersionById(tx, policyVersionId);
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Indigent policy version '${policyVersionId}' was not found in this tenant.`,
      );
    }
    if (existing.status !== 'draft') {
      throw new IndigentInvalidStateError(
        `Only 'draft' indigent policy versions can be submitted (current status: '${existing.status}').`,
      );
    }

    await tx.db.indigentPolicyVersion.update({
      where: { id: existing.id },
      data: {
        status: 'in_review',
        submittedBy: submittedBy.trim(),
        submittedAt: new Date(),
        rowVersion: { increment: 1 },
      },
    });

    const refreshed = await this.getPolicyVersionById(tx, existing.id);
    if (!refreshed) {
      throw new IndigentEntityNotFoundError(
        `Indigent policy version '${policyVersionId}' missing after submit.`,
      );
    }
    return refreshed;
  }

  async approvePolicyVersion(
    tx: TenantTx,
    input: ApproveIndigentPolicyVersionRepoInput,
  ): Promise<IndigentPolicyVersionWithRelations> {
    const existing = await this.getPolicyVersionById(tx, input.policyVersionId);
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Indigent policy version '${input.policyVersionId}' was not found in this tenant.`,
      );
    }

    const effectiveResolutionRef = input.councilResolutionRef?.trim() || existing.councilResolutionRef;

    const approvalCheck = validatePolicyApproval({
      currentStatus: existing.status,
      submittedBy: existing.submittedBy,
      approverSubject: input.approvedBy,
      isDemonstrationPolicy: existing.isDemonstrationPolicy,
      councilResolutionRef: effectiveResolutionRef,
    });
    if (!approvalCheck.ok) {
      if (approvalCheck.reasonCode === 'SOD_VIOLATION') {
        throw new IndigentPolicySodError(approvalCheck.message);
      }
      if (approvalCheck.reasonCode === 'C9_RESOLUTION_REQUIRED') {
        throw new IndigentPolicyC9Error(approvalCheck.message);
      }
      throw new IndigentInvalidStateError(approvalCheck.message);
    }

    // Domain-level overlap check before PostgreSQL btree_gist enforcement
    const siblings = await tx.db.indigentPolicyVersion.findMany({
      where: { municipalityId: tx.tenantId, indigentPolicyId: existing.indigentPolicyId },
    });
    const windowCheck = validatePolicyVersionWindow(
      {
        id: existing.id,
        effectiveFrom: toIsoDate(existing.effectiveFrom),
        effectiveTo: existing.effectiveTo ? toIsoDate(existing.effectiveTo) : null,
      },
      siblings.map((s) => ({
        id: s.id,
        versionNumber: s.versionNumber,
        status: s.status,
        effectiveFrom: toIsoDate(s.effectiveFrom),
        effectiveTo: s.effectiveTo ? toIsoDate(s.effectiveTo) : null,
      })),
    );
    if (!windowCheck.valid) {
      throw new IndigentPolicyOverlapError(windowCheck.message);
    }

    try {
      const updated = await tx.db.indigentPolicyVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          id: existing.id,
          rowVersion: input.expectedRowVersion,
        },
        data: {
          status: 'approved',
          approvedBy: input.approvedBy.trim(),
          approvedAt: new Date(),
          councilResolutionRef: effectiveResolutionRef,
          approvalNotes: input.approvalNotes?.trim() ?? null,
          rowVersion: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new IndigentConcurrencyError(
          `Concurrent update detected on indigent policy version '${existing.id}'.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('ind_pol_ver_active_no_overlap') || msg.includes('23P01')) {
        throw new IndigentPolicyOverlapError(
          'PostgreSQL btree_gist exclusion rejected overlapping approved policy effective dates.',
        );
      }
      if (msg.includes('ind_pol_ver_sod_chk')) {
        throw new IndigentPolicySodError(
          'PostgreSQL Segregation of Duties check rejected self-approval of policy version.',
        );
      }
      throw err;
    }

    const refreshed = await this.getPolicyVersionById(tx, existing.id);
    if (!refreshed) {
      throw new IndigentEntityNotFoundError(
        `Indigent policy version '${existing.id}' missing after approve.`,
      );
    }
    return refreshed;
  }

  async listHouseholds(
    tx: TenantTx,
    options: {
      wardCode?: string | null;
      accountAssociationMode?: AccountAssociationMode | null;
      dwellingType?: DwellingType | null;
      search?: string | null;
      first: number;
      after?: string | null;
    },
  ): Promise<{ items: HouseholdWithRelations[]; hasNextPage: boolean }> {
    const take = Math.min(Math.max(options.first, 1), 100);
    const search = options.search?.trim();

    const rows = await tx.db.household.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.wardCode ? { wardCode: options.wardCode.trim() } : {}),
        ...(options.accountAssociationMode ? { accountAssociationMode: options.accountAssociationMode } : {}),
        ...(options.dwellingType ? { dwellingType: options.dwellingType } : {}),
        ...(search
          ? {
              OR: [
                { householdRef: { contains: search, mode: 'insensitive' } },
                { suburb: { contains: search, mode: 'insensitive' } },
                { wardCode: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        members: { orderBy: [{ isPrimaryApplicant: 'desc' }, { memberRef: 'asc' }] },
        _count: { select: { applications: true } },
      },
      orderBy: [{ householdRef: 'asc' }, { id: 'asc' }],
      take: take + 1,
      ...(options.after ? { cursor: { id: options.after }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > take;
    const items = hasNextPage ? rows.slice(0, take) : rows;
    return { items, hasNextPage };
  }

  async getHouseholdById(tx: TenantTx, id: string): Promise<HouseholdWithRelations | null> {
    return tx.db.household.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        members: { orderBy: [{ isPrimaryApplicant: 'desc' }, { memberRef: 'asc' }] },
        _count: { select: { applications: true } },
      },
    });
  }

  async upsertHousehold(tx: TenantTx, input: UpsertHouseholdRepoInput): Promise<HouseholdWithRelations> {
    if (input.geoAreaId) {
      const geo = await tx.db.geoArea.findFirst({
        where: { municipalityId: tx.tenantId, id: input.geoAreaId },
        select: { id: true },
      });
      if (!geo) {
        throw new IndigentEntityNotFoundError(`GeoArea '${input.geoAreaId}' not found in this tenant.`);
      }
    }
    if (input.propertyReferenceId) {
      const prop = await tx.db.propertyReference.findFirst({
        where: { municipalityId: tx.tenantId, id: input.propertyReferenceId },
        select: { id: true },
      });
      if (!prop) {
        throw new IndigentEntityNotFoundError(
          `PropertyReference '${input.propertyReferenceId}' not found in this tenant.`,
        );
      }
    }
    if (input.customerAccountId) {
      const acc = await tx.db.customerAccount.findFirst({
        where: { municipalityId: tx.tenantId, id: input.customerAccountId },
        select: { id: true },
      });
      if (!acc) {
        throw new IndigentEntityNotFoundError(
          `CustomerAccount '${input.customerAccountId}' not found in this tenant.`,
        );
      }
    }

    const ref = input.householdRef.trim().toUpperCase();
    return tx.db.household.upsert({
      where: {
        municipalityId_householdRef: { municipalityId: tx.tenantId, householdRef: ref },
      },
      create: {
        municipalityId: tx.tenantId,
        householdRef: ref,
        primaryAddressDisplay: input.primaryAddressDisplay.trim(),
        suburb: input.suburb?.trim() ?? null,
        wardCode: input.wardCode.trim(),
        geoAreaId: input.geoAreaId ?? null,
        propertyReferenceId: input.propertyReferenceId ?? null,
        customerAccountId: input.customerAccountId ?? null,
        accountAssociationMode: input.accountAssociationMode,
        dwellingType: input.dwellingType,
        isChildHeaded: input.isChildHeaded ?? false,
        isPensionerHeaded: input.isPensionerHeaded ?? false,
        isDisabledHeaded: input.isDisabledHeaded ?? false,
        declaredHouseholdSize: input.declaredHouseholdSize,
        status: input.status ?? 'active',
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        primaryAddressDisplay: input.primaryAddressDisplay.trim(),
        suburb: input.suburb?.trim() ?? null,
        wardCode: input.wardCode.trim(),
        geoAreaId: input.geoAreaId ?? null,
        propertyReferenceId: input.propertyReferenceId ?? null,
        customerAccountId: input.customerAccountId ?? null,
        accountAssociationMode: input.accountAssociationMode,
        dwellingType: input.dwellingType,
        isChildHeaded: input.isChildHeaded ?? false,
        isPensionerHeaded: input.isPensionerHeaded ?? false,
        isDisabledHeaded: input.isDisabledHeaded ?? false,
        declaredHouseholdSize: input.declaredHouseholdSize,
        ...(input.status ? { status: input.status } : {}),
        version: { increment: 1 },
      },
      include: {
        members: { orderBy: [{ isPrimaryApplicant: 'desc' }, { memberRef: 'asc' }] },
        _count: { select: { applications: true } },
      },
    });
  }

  async upsertHouseholdMember(tx: TenantTx, input: UpsertHouseholdMemberRepoInput): Promise<HouseholdMember> {
    const hh = await tx.db.household.findFirst({
      where: { municipalityId: tx.tenantId, id: input.householdId },
      select: { id: true },
    });
    if (!hh) {
      throw new IndigentEntityNotFoundError(`Household '${input.householdId}' not found in this tenant.`);
    }

    const memberRef = input.memberRef.trim().toUpperCase();
    const idNumberHash = input.rawIdNumber
      ? hashIdentityNumber(tx.tenantId, input.rawIdNumber)
      : hashIdentityNumber(tx.tenantId, `${input.idType}:${memberRef}`);
    const idLastFour = input.rawIdNumber
      ? extractIdLastFour(input.rawIdNumber)
      : (input.idLastFour?.trim() ?? null);
    const incomeDecimal =
      input.declaredMonthlyIncomeZar !== undefined &&
      input.declaredMonthlyIncomeZar !== null &&
      input.declaredMonthlyIncomeZar.trim().length > 0
        ? new Prisma.Decimal(input.declaredMonthlyIncomeZar)
        : null;

    return tx.db.householdMember.upsert({
      where: {
        municipalityId_householdId_memberRef: {
          municipalityId: tx.tenantId,
          householdId: input.householdId,
          memberRef,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        householdId: input.householdId,
        memberRef,
        relationshipToHead: input.relationshipToHead,
        fullNameDisplay: input.fullNameDisplay.trim(),
        idType: input.idType,
        idNumberHash,
        idLastFour,
        birthYear: input.birthYear ?? null,
        isMinor: input.isMinor ?? false,
        isPensioner: input.isPensioner ?? false,
        isDisabled: input.isDisabled ?? false,
        isPrimaryApplicant: input.isPrimaryApplicant ?? false,
        employmentStatus: input.employmentStatus,
        declaredMonthlyIncomeZar: incomeDecimal,
        receivesSocialGrant: input.receivesSocialGrant ?? false,
        isSynthetic: input.isSynthetic ?? false,
      },
      update: {
        relationshipToHead: input.relationshipToHead,
        fullNameDisplay: input.fullNameDisplay.trim(),
        idType: input.idType,
        idNumberHash,
        idLastFour,
        birthYear: input.birthYear ?? null,
        isMinor: input.isMinor ?? false,
        isPensioner: input.isPensioner ?? false,
        isDisabled: input.isDisabled ?? false,
        isPrimaryApplicant: input.isPrimaryApplicant ?? false,
        employmentStatus: input.employmentStatus,
        declaredMonthlyIncomeZar: incomeDecimal,
        receivesSocialGrant: input.receivesSocialGrant ?? false,
        version: { increment: 1 },
      },
    });
  }

  async listApplications(
    tx: TenantTx,
    options: {
      status?: IndigentApplicationStatus | null;
      channel?: ApplicationChannel | null;
      hasMunicipalAccount?: boolean | null;
      householdId?: string | null;
      search?: string | null;
      first: number;
      after?: string | null;
    },
  ): Promise<{ items: IndigentApplicationWithRelations[]; hasNextPage: boolean }> {
    const take = Math.min(Math.max(options.first, 1), 100);
    const search = options.search?.trim();

    const rows = await tx.db.indigentApplication.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.status ? { status: options.status } : {}),
        ...(options.channel ? { channel: options.channel } : {}),
        ...(typeof options.hasMunicipalAccount === 'boolean'
          ? { hasMunicipalAccount: options.hasMunicipalAccount }
          : {}),
        ...(options.householdId ? { householdId: options.householdId } : {}),
        ...(search
          ? {
              OR: [
                { applicationRef: { contains: search, mode: 'insensitive' } },
                { municipalAccountRef: { contains: search, mode: 'insensitive' } },
                { household: { householdRef: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        household: { include: { members: true } },
        applicantMember: true,
        policyVersion: { include: { policy: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: take + 1,
      ...(options.after ? { cursor: { id: options.after }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > take;
    const items = hasNextPage ? rows.slice(0, take) : rows;
    return { items, hasNextPage };
  }

  async createApplication(
    tx: TenantTx,
    input: CreateIndigentApplicationRepoInput,
  ): Promise<IndigentApplicationWithRelations> {
    const hh = await tx.db.household.findFirst({
      where: { municipalityId: tx.tenantId, id: input.householdId },
      include: { members: true },
    });
    if (!hh) {
      throw new IndigentEntityNotFoundError(`Household '${input.householdId}' not found in this tenant.`);
    }

    const policyVersion: IndigentPolicyVersionWithRelations | null = input.policyVersionId
      ? await this.getPolicyVersionById(tx, input.policyVersionId)
      : await tx.db.indigentPolicyVersion.findFirst({
          where: {
            municipalityId: tx.tenantId,
            status: 'approved',
            policy: { isActive: true, deploymentMode: 'full_management' },
          },
          include: {
            policy: true,
            criteria: { orderBy: [{ displayOrder: 'asc' }] },
            _count: { select: { applications: true } },
          },
          orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
        });

    if (!policyVersion) {
      throw new IndigentEntityNotFoundError(
        'No approved IndigentPolicyVersion was found in this tenant to pin to the application.',
      );
    }

    if (input.applicantMemberId) {
      const memberOk = hh.members.some((m) => m.id === input.applicantMemberId);
      if (!memberOk) {
        throw new IndigentEntityNotFoundError(
          `Applicant member '${input.applicantMemberId}' does not belong to household '${hh.householdRef}'.`,
        );
      }
    }

    const comp = summariseHouseholdComposition(
      hh.members.map((m) => ({
        isMinor: m.isMinor,
        isPensioner: m.isPensioner,
        isDisabled: m.isDisabled,
        receivesSocialGrant: m.receivesSocialGrant,
        declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
      })),
      policyVersion.incomeThresholdZar.toFixed(2),
    );

    const appRef = input.applicationRef.trim().toUpperCase();
    return tx.db.indigentApplication.create({
      data: {
        municipalityId: tx.tenantId,
        applicationRef: appRef,
        householdId: hh.id,
        policyVersionId: policyVersion.id,
        applicantMemberId:
          input.applicantMemberId ?? hh.members.find((m) => m.isPrimaryApplicant)?.id ?? null,
        channel: input.channel,
        assistedByOfficer: input.assistedByOfficer?.trim() ?? null,
        hasMunicipalAccount: input.hasMunicipalAccount,
        municipalAccountRef: input.municipalAccountRef?.trim() ?? null,
        declaredGrossMonthlyIncomeZar:
          comp.declaredGrossMonthlyIncomeZar !== null
            ? new Prisma.Decimal(comp.declaredGrossMonthlyIncomeZar)
            : null,
        status: 'draft',
        supportingDocumentIds: input.supportingDocumentIds ?? [],
        alternativeEvidenceUsed: input.alternativeEvidenceUsed ?? false,
        alternativeEvidenceNote: input.alternativeEvidenceNote?.trim() ?? null,
        policySnapshotJson: buildPolicySnapshotJson(
          policyVersion.policy.code,
          policyVersion,
          policyVersion.criteria,
        ),
        createdBy: input.createdBy.trim(),
        isSynthetic: input.isSynthetic ?? false,
      },
      include: {
        household: { include: { members: true } },
        applicantMember: true,
        policyVersion: { include: { policy: true } },
      },
    });
  }

  async submitApplication(
    tx: TenantTx,
    input: { applicationId: string; expectedVersion: number },
  ): Promise<IndigentApplicationWithRelations> {
    const existing = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.applicationId },
      include: {
        household: { include: { members: true } },
        policyVersion: { include: { policy: true, criteria: true } },
      },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${input.applicationId}' was not found in this tenant.`,
      );
    }

    const check = validateApplicationSubmission({
      currentStatus: existing.status,
      policyStatus: existing.policyVersion.status,
      allowAccountlessHouseholds: existing.policyVersion.allowAccountlessHouseholds,
      allowAlternativeEvidence: existing.policyVersion.allowAlternativeEvidence,
      hasMunicipalAccount: existing.hasMunicipalAccount,
      alternativeEvidenceUsed: existing.alternativeEvidenceUsed,
      recordedMemberCount: existing.household.members.length,
    });
    if (!check.ok) {
      throw new IndigentInvalidStateError(check.message);
    }

    const comp = summariseHouseholdComposition(
      existing.household.members.map((m) => ({
        isMinor: m.isMinor,
        isPensioner: m.isPensioner,
        isDisabled: m.isDisabled,
        receivesSocialGrant: m.receivesSocialGrant,
        declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
      })),
      existing.policyVersion.incomeThresholdZar.toFixed(2),
    );

    const updated = await tx.db.indigentApplication.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: existing.id,
        version: input.expectedVersion,
      },
      data: {
        status: 'submitted',
        submittedAt: new Date(),
        incompleteReason: null,
        declaredGrossMonthlyIncomeZar:
          comp.declaredGrossMonthlyIncomeZar !== null
            ? new Prisma.Decimal(comp.declaredGrossMonthlyIncomeZar)
            : null,
        policySnapshotJson: buildPolicySnapshotJson(
          existing.policyVersion.policy.code,
          existing.policyVersion,
          existing.policyVersion.criteria,
        ),
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) {
      throw new IndigentConcurrencyError(
        `Concurrent modification detected on indigent application '${existing.applicationRef}'.`,
      );
    }

    const refreshed = await tx.db.indigentApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: existing.id },
      include: {
        household: { include: { members: true } },
        applicantMember: true,
        policyVersion: { include: { policy: true } },
      },
    });
    if (!refreshed) {
      throw new IndigentEntityNotFoundError(
        `Indigent application '${existing.id}' disappeared after submit.`,
      );
    }
    return refreshed;
  }

  /**
   * Idempotently imports Sprint 7 synthetic indigent policies, versions, criteria, households,
   * members, and applications. Re-running produces 0 duplicate rows.
   */
  async importSyntheticIndigentSprint7(
    tx: TenantTx,
    dataset: SyntheticIndigentSprint7Dataset,
    actorSubject = 'seed-indigent-s7',
  ): Promise<SyntheticIndigentSprint7ImportSummary> {
    let policiesImported = 0;
    let policyVersionsImported = 0;
    let criteriaImported = 0;
    let householdsImported = 0;
    let membersImported = 0;
    let applicationsImported = 0;

    const policyVerByKey = new Map<
      string,
      IndigentPolicyVersion & { policy: IndigentPolicy; criteria: EligibilityCriteria[] }
    >();

    for (const p of dataset.policies) {
      const savedPolicy = await tx.db.indigentPolicy.upsert({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: p.code } },
        create: {
          municipalityId: tx.tenantId,
          code: p.code,
          name: p.name,
          deploymentMode: p.deploymentMode,
          description: p.description,
          isActive: true,
          isSynthetic: true,
          createdBy: actorSubject,
        },
        update: {
          name: p.name,
          deploymentMode: p.deploymentMode,
          description: p.description,
          isSynthetic: true,
        },
      });
      policiesImported += 1;

      for (const v of p.versions) {
        const savedVer = await tx.db.indigentPolicyVersion.upsert({
          where: {
            municipalityId_indigentPolicyId_versionNumber: {
              municipalityId: tx.tenantId,
              indigentPolicyId: savedPolicy.id,
              versionNumber: v.versionNumber,
            },
          },
          create: {
            municipalityId: tx.tenantId,
            indigentPolicyId: savedPolicy.id,
            versionNumber: v.versionNumber,
            title: v.title,
            status: v.status,
            effectiveFrom: new Date(`${v.effectiveFrom}T00:00:00.000Z`),
            effectiveTo: v.effectiveTo ? new Date(`${v.effectiveTo}T00:00:00.000Z`) : null,
            incomeThresholdZar: new Prisma.Decimal(v.incomeThresholdZar),
            propertyValueThresholdZar: v.propertyValueThresholdZar
              ? new Prisma.Decimal(v.propertyValueThresholdZar)
              : null,
            registrationValidityMonths: v.registrationValidityMonths,
            renewalNoticeDays: v.renewalNoticeDays,
            appealWindowDays: v.appealWindowDays,
            allowAccountlessHouseholds: v.allowAccountlessHouseholds,
            allowAlternativeEvidence: v.allowAlternativeEvidence,
            requiredDocumentTypes: v.requiredDocumentTypes,
            alternativeEvidenceTypes: v.alternativeEvidenceTypes,
            councilResolutionRef: v.councilResolutionRef,
            isDemonstrationPolicy: v.isDemonstrationPolicy,
            policySnapshotSha256: v.policySnapshotSha256,
            createdBy: actorSubject,
            submittedBy: v.submittedBy,
            submittedAt: v.submittedAt ? new Date(v.submittedAt) : null,
            approvedBy: v.approvedBy,
            approvedAt: v.approvedAt ? new Date(v.approvedAt) : null,
            isSynthetic: true,
          },
          update: {
            title: v.title,
            policySnapshotSha256: v.policySnapshotSha256,
            isSynthetic: true,
          },
        });
        policyVersionsImported += 1;

        const savedCriteria: EligibilityCriteria[] = [];
        for (const c of v.criteria) {
          const sc = await tx.db.eligibilityCriteria.upsert({
            where: {
              municipalityId_policyVersionId_criteriaCode: {
                municipalityId: tx.tenantId,
                policyVersionId: savedVer.id,
                criteriaCode: c.criteriaCode,
              },
            },
            create: {
              municipalityId: tx.tenantId,
              policyVersionId: savedVer.id,
              criteriaCode: c.criteriaCode,
              category: c.category,
              name: c.name,
              description: c.description ?? null,
              ruleDefinitionJson: c.ruleDefinitionJson as Prisma.InputJsonValue,
              isMandatory: c.isMandatory,
              allowAlternativeEvidence: c.allowAlternativeEvidence,
              displayOrder: c.displayOrder,
              isSynthetic: true,
            },
            update: {
              name: c.name,
              description: c.description ?? null,
              displayOrder: c.displayOrder,
              isSynthetic: true,
            },
          });
          savedCriteria.push(sc);
          criteriaImported += 1;
        }

        policyVerByKey.set(`${p.code}:${v.versionNumber}`, {
          ...savedVer,
          policy: savedPolicy,
          criteria: savedCriteria,
        });
      }
    }

    const hhByRef = new Map<string, { id: string; members: HouseholdMember[] }>();
    const memberByRef = new Map<string, HouseholdMember>();

    for (const h of dataset.households) {
      const savedHh = await tx.db.household.upsert({
        where: { municipalityId_householdRef: { municipalityId: tx.tenantId, householdRef: h.householdRef } },
        create: {
          municipalityId: tx.tenantId,
          householdRef: h.householdRef,
          primaryAddressDisplay: h.primaryAddressDisplay,
          suburb: h.suburb,
          wardCode: h.wardCode,
          accountAssociationMode: h.accountAssociationMode,
          dwellingType: h.dwellingType,
          isChildHeaded: h.isChildHeaded,
          isPensionerHeaded: h.isPensionerHeaded,
          isDisabledHeaded: h.isDisabledHeaded,
          declaredHouseholdSize: h.declaredHouseholdSize,
          status: 'active',
          isSynthetic: true,
        },
        update: {
          primaryAddressDisplay: h.primaryAddressDisplay,
          suburb: h.suburb,
          wardCode: h.wardCode,
          accountAssociationMode: h.accountAssociationMode,
          dwellingType: h.dwellingType,
          isSynthetic: true,
        },
      });
      householdsImported += 1;

      const savedMembers: HouseholdMember[] = [];
      for (const m of h.members) {
        const savedMem = await tx.db.householdMember.upsert({
          where: {
            municipalityId_householdId_memberRef: {
              municipalityId: tx.tenantId,
              householdId: savedHh.id,
              memberRef: m.memberRef,
            },
          },
          create: {
            municipalityId: tx.tenantId,
            householdId: savedHh.id,
            memberRef: m.memberRef,
            relationshipToHead: m.relationshipToHead,
            fullNameDisplay: m.fullNameDisplay,
            idType: m.idType,
            idNumberHash: m.idNumberHash,
            idLastFour: m.idLastFour,
            birthYear: m.birthYear,
            isMinor: m.isMinor,
            isPensioner: m.isPensioner,
            isDisabled: m.isDisabled,
            isPrimaryApplicant: m.isPrimaryApplicant,
            employmentStatus: m.employmentStatus,
            declaredMonthlyIncomeZar:
              m.declaredMonthlyIncomeZar !== null ? new Prisma.Decimal(m.declaredMonthlyIncomeZar) : null,
            receivesSocialGrant: m.receivesSocialGrant,
            isSynthetic: true,
          },
          update: {
            fullNameDisplay: m.fullNameDisplay,
            employmentStatus: m.employmentStatus,
            declaredMonthlyIncomeZar:
              m.declaredMonthlyIncomeZar !== null ? new Prisma.Decimal(m.declaredMonthlyIncomeZar) : null,
            isSynthetic: true,
          },
        });
        savedMembers.push(savedMem);
        memberByRef.set(m.memberRef, savedMem);
        membersImported += 1;
      }

      hhByRef.set(h.householdRef, { id: savedHh.id, members: savedMembers });
    }

    for (const a of dataset.applications) {
      const hh = hhByRef.get(a.householdRef);
      const pv = policyVerByKey.get(`${a.policyCode}:${a.policyVersionNumber}`);
      if (!hh || !pv) continue;

      const applicant = memberByRef.get(a.applicantMemberRef) ?? null;
      const comp = summariseHouseholdComposition(
        hh.members.map((m) => ({
          isMinor: m.isMinor,
          isPensioner: m.isPensioner,
          isDisabled: m.isDisabled,
          receivesSocialGrant: m.receivesSocialGrant,
          declaredMonthlyIncomeZar: m.declaredMonthlyIncomeZar ? m.declaredMonthlyIncomeZar.toFixed(2) : null,
        })),
        pv.incomeThresholdZar.toFixed(2),
      );

      await tx.db.indigentApplication.upsert({
        where: {
          municipalityId_applicationRef: { municipalityId: tx.tenantId, applicationRef: a.applicationRef },
        },
        create: {
          municipalityId: tx.tenantId,
          applicationRef: a.applicationRef,
          householdId: hh.id,
          policyVersionId: pv.id,
          applicantMemberId: applicant?.id ?? null,
          channel: a.channel,
          assistedByOfficer: a.assistedByOfficer,
          hasMunicipalAccount: a.hasMunicipalAccount,
          municipalAccountRef: a.municipalAccountRef,
          declaredGrossMonthlyIncomeZar:
            comp.declaredGrossMonthlyIncomeZar !== null
              ? new Prisma.Decimal(comp.declaredGrossMonthlyIncomeZar)
              : null,
          status: a.status,
          submittedAt: a.submittedAt ? new Date(a.submittedAt) : null,
          incompleteReason: a.incompleteReason,
          additionalInfoRequestedNote: a.additionalInfoRequestedNote,
          supportingDocumentIds: [],
          alternativeEvidenceUsed: a.alternativeEvidenceUsed,
          alternativeEvidenceNote: a.alternativeEvidenceNote,
          policySnapshotJson: buildPolicySnapshotJson(pv.policy.code, pv, pv.criteria),
          createdBy: actorSubject,
          isSynthetic: true,
        },
        update: {
          channel: a.channel,
          assistedByOfficer: a.assistedByOfficer,
          hasMunicipalAccount: a.hasMunicipalAccount,
          municipalAccountRef: a.municipalAccountRef,
          declaredGrossMonthlyIncomeZar:
            comp.declaredGrossMonthlyIncomeZar !== null
              ? new Prisma.Decimal(comp.declaredGrossMonthlyIncomeZar)
              : null,
          alternativeEvidenceUsed: a.alternativeEvidenceUsed,
          alternativeEvidenceNote: a.alternativeEvidenceNote,
          isSynthetic: true,
        },
      });
      applicationsImported += 1;
    }

    return {
      metroCode: dataset.metroCode,
      policiesImported,
      policyVersionsImported,
      criteriaImported,
      householdsImported,
      membersImported,
      applicationsImported,
      asOf: dataset.asOfIso,
    };
  }
}
