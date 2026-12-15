import Decimal from 'decimal.js';

import {
  validateActorIndependence,
  validateBenefitAllocation,
  validateBenefitAllocationStatusChange,
  validateBenefitPackageGovernance,
  validateBenefitTypeSchedule,
  validateDebtReliefApplicationConfirmation,
  validateDebtReliefDecision,
  validateDebtReliefSubmission,
  type BenefitAllocationStatusCode,
  type BenefitAssociationModeCode,
  type BenefitCategoryCode,
  type BenefitDeliveryStateCode,
  type BenefitPackageItem,
  type BenefitUnitTypeCode,
  type DebtReliefStatusCode,
  type SyntheticIndigentSprint10Dataset,
} from '@m360/indigent-engine';

import {
  Prisma,
  type Beneficiary,
  type BenefitAllocation,
  type BenefitPackage,
  type BenefitType,
  type CustomerAccount,
  type DebtReliefApplication,
  type Household,
  type IndigentPolicy,
  type IndigentPolicyVersion,
  type IndigentRegistration,
  type Meter,
} from '../generated/tenant-prisma/client.js';
import {
  IndigentConcurrencyError,
  IndigentEntityNotFoundError,
  IndigentInvalidStateError,
} from './indigent-foundation.repository.js';
import type { TenantTx } from './tenant-context.js';

export class IndigentBenefitsSodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentBenefitsSodError';
  }
}

export class IndigentBenefitsC9Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndigentBenefitsC9Error';
  }
}

export type BenefitPackageWithRelations = BenefitPackage & {
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
};

export type BenefitAllocationWithRelations = BenefitAllocation & {
  registration: IndigentRegistration;
  beneficiary: Beneficiary;
  household: Household;
  benefitPackage: BenefitPackage;
  benefitType: BenefitType;
  customerAccount: CustomerAccount | null;
  meter: Meter | null;
};

export type DebtReliefApplicationWithRelations = DebtReliefApplication & {
  registration: IndigentRegistration;
  beneficiary: Beneficiary;
  household: Household;
  policyVersion: IndigentPolicyVersion & { policy: IndigentPolicy };
  customerAccount: CustomerAccount | null;
};

export interface IndigentBenefitsSummary {
  totalBenefitTypes: number;
  activeBenefitTypes: number;
  accountlessBenefitTypes: number;
  totalBenefitPackages: number;
  activeBenefitPackages: number;
  accountlessBenefitPackages: number;
  totalBenefitAllocations: number;
  activeBenefitAllocations: number;
  pendingAuthorisationAllocations: number;
  accountlessOrCommunalAllocations: number;
  approvedNotYetAllocatedCount: number;
  allocatedPendingDeliveryCount: number;
  billedOrVendedCount: number;
  deliveryDiscrepancyCount: number;
  totalAllocatedMonthlyValueZar: string;
  totalDebtReliefApplications: number;
  pendingDebtReliefCount: number;
  approvedForErpCount: number;
  verifiedAppliedDebtReliefCount: number;
  totalRequestedWriteOffZar: string;
  totalApprovedWriteOffZar: string;
  totalVerifiedAppliedZar: string;
  hasSyntheticData: boolean;
}

export interface UpsertBenefitTypeRepoInput {
  code: string;
  name: string;
  category: BenefitCategoryCode;
  unitType: BenefitUnitTypeCode;
  monthlyQuantityAllowance?: string | null;
  monthlySubsidyCapZar?: string | null;
  ratesRebatePercentage?: string | null;
  supportsAccountlessHouseholds?: boolean;
  councilResolutionRef?: string | null;
  isDemonstrationSchedule?: boolean;
  description?: string | null;
  isActive?: boolean;
  isSynthetic?: boolean;
}

export interface UpsertBenefitPackageRepoInput {
  policyVersionId: string;
  packageCode: string;
  name: string;
  eligibilityTier: string;
  supportsAccountlessHouseholds?: boolean;
  entitlements: BenefitPackageItem[];
  councilResolutionRef?: string | null;
  isDemonstrationPackage?: boolean;
  description?: string | null;
  isActive?: boolean;
  isSynthetic?: boolean;
}

export interface CreateBenefitAllocationRepoInput {
  registrationId: string;
  benefitPackageId: string;
  benefitTypeId: string;
  allocationRef: string;
  associationMode: BenefitAssociationModeCode;
  customerAccountId?: string | null;
  municipalAccountRef?: string | null;
  meterId?: string | null;
  meterNumberRef?: string | null;
  communalPointRef?: string | null;
  allocatedMonthlyQuantity?: string | null;
  allocatedMonthlyValueZar?: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  deliveryState?: BenefitDeliveryStateCode;
  notes?: string | null;
  isSynthetic?: boolean;
}

export interface AuthoriseBenefitAllocationRepoInput {
  allocationId: string;
  authorisedBy: string;
  deliveryState?: BenefitDeliveryStateCode;
  notes?: string | null;
  expectedVersion?: number;
}

export interface UpdateBenefitAllocationStatusRepoInput {
  allocationId: string;
  targetStatus?: BenefitAllocationStatusCode;
  deliveryState?: BenefitDeliveryStateCode;
  reason: string;
  expectedVersion?: number;
}

export interface LinkBenefitAllocationAccountMeterRepoInput {
  allocationId: string;
  associationMode?: BenefitAssociationModeCode;
  customerAccountId?: string | null;
  municipalAccountRef?: string | null;
  meterId?: string | null;
  meterNumberRef?: string | null;
  communalPointRef?: string | null;
  expectedVersion?: number;
}

export interface CreateDebtReliefApplicationRepoInput {
  registrationId: string;
  debtReliefRef: string;
  customerAccountId?: string | null;
  municipalAccountRef?: string | null;
  arrearsBalanceAsOfZar: string;
  requestedWriteOffZar: string;
  writeOffConditionSummary: string;
  councilResolutionRef?: string | null;
  supportingDocumentIds?: string[];
  isSynthetic?: boolean;
}

export interface DecideDebtReliefApplicationRepoInput {
  debtReliefApplicationId: string;
  outcome: 'approved_for_erp_instruction' | 'declined';
  approvedWriteOffZar?: string | null;
  decisionNote: string;
  decidedBy: string;
  expectedVersion?: number;
}

export interface ConfirmDebtReliefAppliedRepoInput {
  debtReliefApplicationId: string;
  verifiedAppliedZar: string;
  erpJournalRef: string;
  verificationNote: string;
  verifiedBy: string;
  expectedVersion?: number;
}

export interface SyntheticIndigentSprint10ImportSummary {
  metroCode: string;
  benefitTypesImported: number;
  benefitTypesSkipped: number;
  benefitPackagesImported: number;
  benefitPackagesSkipped: number;
  allocationsImported: number;
  allocationsSkipped: number;
  debtReliefImported: number;
  debtReliefSkipped: number;
  isSynthetic: true;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function decodeCursorId(cursor?: string | null): string | null {
  if (!cursor) return null;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8').trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function encodeCursorId(id: string): string {
  return Buffer.from(id, 'utf8').toString('base64url');
}

const ALLOCATION_INCLUDE = {
  registration: true,
  beneficiary: true,
  household: true,
  benefitPackage: true,
  benefitType: true,
  customerAccount: true,
  meter: true,
} as const;

const DEBT_RELIEF_INCLUDE = {
  registration: true,
  beneficiary: true,
  household: true,
  policyVersion: { include: { policy: true } },
  customerAccount: true,
} as const;

/**
 * Tenant-scoped repository for Phase 4C — Sprint 10 M360 Indigent Benefit Packages,
 * Account/Meter Associations (strictly optional CustomerAccount/Meter FKs so standalone Mode 1
 * works without an M360 Revenue licence), Benefit Allocations & Approved Debt Relief Applications.
 *
 * All operations require `TenantTx` (PostgreSQL forced RLS + sequential awaits).
 */
export class IndigentBenefitsRepository {
  async getBenefitsSummary(tx: TenantTx): Promise<IndigentBenefitsSummary> {
    const types = await tx.db.benefitType.findMany({
      where: { municipalityId: tx.tenantId },
      select: { isActive: true, supportsAccountlessHouseholds: true, isSynthetic: true },
    });
    const packages = await tx.db.benefitPackage.findMany({
      where: { municipalityId: tx.tenantId },
      select: { isActive: true, supportsAccountlessHouseholds: true, isSynthetic: true },
    });
    const allocations = await tx.db.benefitAllocation.findMany({
      where: { municipalityId: tx.tenantId },
      select: {
        allocationStatus: true,
        deliveryState: true,
        associationMode: true,
        allocatedMonthlyValueZar: true,
        isSynthetic: true,
      },
    });
    const debtReliefs = await tx.db.debtReliefApplication.findMany({
      where: { municipalityId: tx.tenantId },
      select: {
        status: true,
        requestedWriteOffZar: true,
        approvedWriteOffZar: true,
        verifiedAppliedZar: true,
        isSynthetic: true,
      },
    });

    let totalAllocatedMonthlyValue = new Decimal(0);
    let activeBenefitAllocations = 0;
    let pendingAuthorisationAllocations = 0;
    let accountlessOrCommunalAllocations = 0;
    let approvedNotYetAllocatedCount = 0;
    let allocatedPendingDeliveryCount = 0;
    let billedOrVendedCount = 0;
    let deliveryDiscrepancyCount = 0;

    for (const a of allocations) {
      if (a.allocationStatus === 'active') activeBenefitAllocations += 1;
      if (a.allocationStatus === 'pending_authorisation') pendingAuthorisationAllocations += 1;
      if (
        a.associationMode === 'shared_or_communal_meter' ||
        a.associationMode === 'informal_settlement_voucher'
      ) {
        accountlessOrCommunalAllocations += 1;
      }
      if (a.deliveryState === 'approved_not_yet_allocated') approvedNotYetAllocatedCount += 1;
      if (a.deliveryState === 'allocated_pending_delivery') allocatedPendingDeliveryCount += 1;
      if (a.deliveryState === 'billed_or_vended') billedOrVendedCount += 1;
      if (a.deliveryState === 'delivery_discrepancy_flagged') deliveryDiscrepancyCount += 1;
      if (
        (a.allocationStatus === 'active' || a.allocationStatus === 'pending_authorisation') &&
        a.allocatedMonthlyValueZar !== null
      ) {
        totalAllocatedMonthlyValue = totalAllocatedMonthlyValue.plus(
          new Decimal(a.allocatedMonthlyValueZar.toString()),
        );
      }
    }

    let pendingDebtReliefCount = 0;
    let approvedForErpCount = 0;
    let verifiedAppliedDebtReliefCount = 0;
    let totalRequested = new Decimal(0);
    let totalApproved = new Decimal(0);
    let totalVerified = new Decimal(0);

    for (const d of debtReliefs) {
      if (d.status === 'submitted' || d.status === 'under_review' || d.status === 'draft') {
        pendingDebtReliefCount += 1;
      }
      if (d.status === 'approved_for_erp_instruction') approvedForErpCount += 1;
      if (d.status === 'verified_applied') verifiedAppliedDebtReliefCount += 1;
      totalRequested = totalRequested.plus(new Decimal(d.requestedWriteOffZar.toString()));
      if (d.approvedWriteOffZar !== null) {
        totalApproved = totalApproved.plus(new Decimal(d.approvedWriteOffZar.toString()));
      }
      if (d.verifiedAppliedZar !== null) {
        totalVerified = totalVerified.plus(new Decimal(d.verifiedAppliedZar.toString()));
      }
    }

    const hasSyntheticData =
      types.some((t) => t.isSynthetic) ||
      packages.some((p) => p.isSynthetic) ||
      allocations.some((a) => a.isSynthetic) ||
      debtReliefs.some((d) => d.isSynthetic);

    return {
      totalBenefitTypes: types.length,
      activeBenefitTypes: types.filter((t) => t.isActive).length,
      accountlessBenefitTypes: types.filter((t) => t.supportsAccountlessHouseholds).length,
      totalBenefitPackages: packages.length,
      activeBenefitPackages: packages.filter((p) => p.isActive).length,
      accountlessBenefitPackages: packages.filter((p) => p.supportsAccountlessHouseholds).length,
      totalBenefitAllocations: allocations.length,
      activeBenefitAllocations,
      pendingAuthorisationAllocations,
      accountlessOrCommunalAllocations,
      approvedNotYetAllocatedCount,
      allocatedPendingDeliveryCount,
      billedOrVendedCount,
      deliveryDiscrepancyCount,
      totalAllocatedMonthlyValueZar: totalAllocatedMonthlyValue.toFixed(2),
      totalDebtReliefApplications: debtReliefs.length,
      pendingDebtReliefCount,
      approvedForErpCount,
      verifiedAppliedDebtReliefCount,
      totalRequestedWriteOffZar: totalRequested.toFixed(2),
      totalApprovedWriteOffZar: totalApproved.toFixed(2),
      totalVerifiedAppliedZar: totalVerified.toFixed(2),
      hasSyntheticData,
    };
  }

  async listBenefitTypes(
    tx: TenantTx,
    filter: { category?: BenefitCategoryCode; isActive?: boolean } = {},
  ): Promise<BenefitType[]> {
    return tx.db.benefitType.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.category ? { category: filter.category } : {}),
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
      },
      orderBy: [{ code: 'asc' }],
    });
  }

  async upsertBenefitType(
    tx: TenantTx,
    input: UpsertBenefitTypeRepoInput,
    actorSubject: string,
  ): Promise<BenefitType> {
    const isDemo = input.isDemonstrationSchedule ?? true;
    const validation = validateBenefitTypeSchedule({
      monthlyQuantityAllowance: input.monthlyQuantityAllowance ?? null,
      monthlySubsidyCapZar: input.monthlySubsidyCapZar ?? null,
      ratesRebatePercentage: input.ratesRebatePercentage ?? null,
      isDemonstrationSchedule: isDemo,
      councilResolutionRef: input.councilResolutionRef ?? null,
    });
    if (!validation.valid) {
      if (validation.c9Violation) {
        throw new IndigentBenefitsC9Error(validation.errors.join(' '));
      }
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    const code = input.code.trim().toUpperCase();
    const existing = await tx.db.benefitType.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
    });

    if (existing) {
      return tx.db.benefitType.update({
        where: { id: existing.id },
        data: {
          name: input.name.trim(),
          category: input.category,
          unitType: input.unitType,
          monthlyQuantityAllowance:
            input.monthlyQuantityAllowance !== undefined && input.monthlyQuantityAllowance !== null
              ? new Prisma.Decimal(input.monthlyQuantityAllowance)
              : null,
          monthlySubsidyCapZar:
            input.monthlySubsidyCapZar !== undefined && input.monthlySubsidyCapZar !== null
              ? new Prisma.Decimal(input.monthlySubsidyCapZar)
              : null,
          ratesRebatePercentage:
            input.ratesRebatePercentage !== undefined && input.ratesRebatePercentage !== null
              ? new Prisma.Decimal(input.ratesRebatePercentage)
              : null,
          supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? existing.supportsAccountlessHouseholds,
          councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
          isDemonstrationSchedule: isDemo,
          description: input.description?.trim() ?? null,
          isActive: input.isActive ?? existing.isActive,
          version: { increment: 1 },
        },
      });
    }

    return tx.db.benefitType.create({
      data: {
        municipalityId: tx.tenantId,
        code,
        name: input.name.trim(),
        category: input.category,
        unitType: input.unitType,
        monthlyQuantityAllowance:
          input.monthlyQuantityAllowance !== undefined && input.monthlyQuantityAllowance !== null
            ? new Prisma.Decimal(input.monthlyQuantityAllowance)
            : null,
        monthlySubsidyCapZar:
          input.monthlySubsidyCapZar !== undefined && input.monthlySubsidyCapZar !== null
            ? new Prisma.Decimal(input.monthlySubsidyCapZar)
            : null,
        ratesRebatePercentage:
          input.ratesRebatePercentage !== undefined && input.ratesRebatePercentage !== null
            ? new Prisma.Decimal(input.ratesRebatePercentage)
            : null,
        supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? true,
        councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
        isDemonstrationSchedule: isDemo,
        description: input.description?.trim() ?? null,
        isActive: input.isActive ?? true,
        isSynthetic: input.isSynthetic ?? false,
        createdBy: actorSubject,
      },
    });
  }

  async listBenefitPackages(
    tx: TenantTx,
    filter: { policyVersionId?: string; isActive?: boolean } = {},
  ): Promise<BenefitPackageWithRelations[]> {
    return tx.db.benefitPackage.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(filter.policyVersionId ? { policyVersionId: filter.policyVersionId } : {}),
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
      },
      include: { policyVersion: { include: { policy: true } } },
      orderBy: [{ packageCode: 'asc' }],
    });
  }

  async upsertBenefitPackage(
    tx: TenantTx,
    input: UpsertBenefitPackageRepoInput,
    actorSubject: string,
  ): Promise<BenefitPackageWithRelations> {
    const policyVersion = await tx.db.indigentPolicyVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: input.policyVersionId },
    });
    if (!policyVersion) {
      throw new IndigentEntityNotFoundError(
        `IndigentPolicyVersion "${input.policyVersionId}" was not found in this municipality.`,
      );
    }

    const isDemo = input.isDemonstrationPackage ?? true;
    const packageCode = input.packageCode.trim().toUpperCase();
    const validation = validateBenefitPackageGovernance({
      packageCode,
      policyVersionId: input.policyVersionId,
      eligibilityTier: input.eligibilityTier,
      supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? true,
      entitlements: input.entitlements,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationPackage: isDemo,
    });
    if (!validation.valid) {
      if (validation.c9Violation) {
        throw new IndigentBenefitsC9Error(validation.errors.join(' '));
      }
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    const existing = await tx.db.benefitPackage.findUnique({
      where: {
        municipalityId_policyVersionId_packageCode: {
          municipalityId: tx.tenantId,
          policyVersionId: input.policyVersionId,
          packageCode,
        },
      },
    });

    if (existing) {
      return tx.db.benefitPackage.update({
        where: { id: existing.id },
        data: {
          name: input.name.trim(),
          eligibilityTier: input.eligibilityTier.trim(),
          supportsAccountlessHouseholds:
            input.supportsAccountlessHouseholds ?? existing.supportsAccountlessHouseholds,
          entitlementsJson: input.entitlements,
          packageSnapshotSha256: validation.packageSnapshotSha256,
          councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
          isDemonstrationPackage: isDemo,
          description: input.description?.trim() ?? null,
          isActive: input.isActive ?? existing.isActive,
          version: { increment: 1 },
        },
        include: { policyVersion: { include: { policy: true } } },
      });
    }

    return tx.db.benefitPackage.create({
      data: {
        municipalityId: tx.tenantId,
        policyVersionId: input.policyVersionId,
        packageCode,
        name: input.name.trim(),
        eligibilityTier: input.eligibilityTier.trim(),
        supportsAccountlessHouseholds: input.supportsAccountlessHouseholds ?? true,
        entitlementsJson: input.entitlements,
        packageSnapshotSha256: validation.packageSnapshotSha256,
        councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
        isDemonstrationPackage: isDemo,
        description: input.description?.trim() ?? null,
        isActive: input.isActive ?? true,
        isSynthetic: input.isSynthetic ?? false,
        createdBy: actorSubject,
      },
      include: { policyVersion: { include: { policy: true } } },
    });
  }

  async listBenefitAllocations(
    tx: TenantTx,
    opts: {
      registrationId?: string;
      beneficiaryId?: string;
      benefitTypeId?: string;
      allocationStatus?: BenefitAllocationStatusCode;
      deliveryState?: BenefitDeliveryStateCode;
      associationMode?: BenefitAssociationModeCode;
      cursor?: string;
      first?: number;
    } = {},
  ): Promise<{
    nodes: BenefitAllocationWithRelations[];
    hasNextPage: boolean;
    nextCursor: string | null;
    totalCount: number;
  }> {
    const limit = Math.max(1, Math.min(opts.first ?? 50, 100));
    const afterId = decodeCursorId(opts.cursor);

    const where: Prisma.BenefitAllocationWhereInput = {
      municipalityId: tx.tenantId,
      ...(opts.registrationId ? { registrationId: opts.registrationId } : {}),
      ...(opts.beneficiaryId ? { beneficiaryId: opts.beneficiaryId } : {}),
      ...(opts.benefitTypeId ? { benefitTypeId: opts.benefitTypeId } : {}),
      ...(opts.allocationStatus
        ? { allocationStatus: opts.allocationStatus }
        : {}),
      ...(opts.deliveryState ? { deliveryState: opts.deliveryState } : {}),
      ...(opts.associationMode
        ? { associationMode: opts.associationMode }
        : {}),
    };

    const totalCount = await tx.db.benefitAllocation.count({ where });
    const rows = await tx.db.benefitAllocation.findMany({
      where,
      include: ALLOCATION_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > limit;
    const nodes = hasNextPage ? rows.slice(0, limit) : rows;
    const last = nodes.at(-1);
    return {
      nodes,
      hasNextPage,
      nextCursor: hasNextPage && last ? encodeCursorId(last.id) : null,
      totalCount,
    };
  }

  async createBenefitAllocation(
    tx: TenantTx,
    input: CreateBenefitAllocationRepoInput,
    actorSubject: string,
  ): Promise<BenefitAllocationWithRelations> {
    const registration = await tx.db.indigentRegistration.findFirst({
      where: { municipalityId: tx.tenantId, id: input.registrationId },
    });
    if (!registration) {
      throw new IndigentEntityNotFoundError(
        `IndigentRegistration "${input.registrationId}" was not found in this municipality.`,
      );
    }

    const benefitPackage = await tx.db.benefitPackage.findFirst({
      where: { municipalityId: tx.tenantId, id: input.benefitPackageId },
    });
    if (!benefitPackage) {
      throw new IndigentEntityNotFoundError(
        `BenefitPackage "${input.benefitPackageId}" was not found in this municipality.`,
      );
    }

    const benefitType = await tx.db.benefitType.findFirst({
      where: { municipalityId: tx.tenantId, id: input.benefitTypeId },
    });
    if (!benefitType) {
      throw new IndigentEntityNotFoundError(
        `BenefitType "${input.benefitTypeId}" was not found in this municipality.`,
      );
    }

    if (input.customerAccountId) {
      const account = await tx.db.customerAccount.findFirst({
        where: { municipalityId: tx.tenantId, id: input.customerAccountId },
      });
      if (!account) {
        throw new IndigentEntityNotFoundError(
          `CustomerAccount "${input.customerAccountId}" was not found in this municipality.`,
        );
      }
    }

    if (input.meterId) {
      const meter = await tx.db.meter.findFirst({
        where: { municipalityId: tx.tenantId, id: input.meterId },
      });
      if (!meter) {
        throw new IndigentEntityNotFoundError(
          `Meter "${input.meterId}" was not found in this municipality.`,
        );
      }
    }

    const validation = validateBenefitAllocation({
      registrationStatus: registration.status,
      registrationEffectiveFrom: toIsoDate(registration.effectiveFrom),
      registrationEffectiveTo: toIsoDate(registration.effectiveTo),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo,
      associationMode: input.associationMode,
      customerAccountId: input.customerAccountId ?? null,
      meterId: input.meterId ?? null,
      municipalAccountRef: input.municipalAccountRef ?? null,
      meterNumberRef: input.meterNumberRef ?? null,
      communalPointRef: input.communalPointRef ?? null,
      allocatedMonthlyQuantity: input.allocatedMonthlyQuantity ?? null,
      allocatedMonthlyValueZar: input.allocatedMonthlyValueZar ?? null,
    });
    if (!validation.valid) {
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    const allocationRef = input.allocationRef.trim().toUpperCase();
    const existing = await tx.db.benefitAllocation.findUnique({
      where: {
        municipalityId_allocationRef: { municipalityId: tx.tenantId, allocationRef },
      },
    });
    if (existing) {
      throw new IndigentInvalidStateError(
        `BenefitAllocation reference "${allocationRef}" already exists in this municipality.`,
      );
    }

    return tx.db.benefitAllocation.create({
      data: {
        municipalityId: tx.tenantId,
        allocationRef,
        registrationId: registration.id,
        beneficiaryId: registration.beneficiaryId,
        householdId: registration.householdId,
        benefitPackageId: benefitPackage.id,
        benefitTypeId: benefitType.id,
        associationMode: input.associationMode,
        customerAccountId: input.customerAccountId ?? null,
        municipalAccountRef: input.municipalAccountRef?.trim() ?? null,
        meterId: input.meterId ?? null,
        meterNumberRef: input.meterNumberRef?.trim() ?? null,
        communalPointRef: input.communalPointRef?.trim() ?? null,
        effectiveFrom: parseIsoDate(input.effectiveFrom),
        effectiveTo: parseIsoDate(input.effectiveTo),
        allocatedMonthlyQuantity:
          validation.allocatedMonthlyQuantity !== null
            ? new Prisma.Decimal(validation.allocatedMonthlyQuantity)
            : null,
        allocatedMonthlyValueZar:
          validation.allocatedMonthlyValueZar !== null
            ? new Prisma.Decimal(validation.allocatedMonthlyValueZar)
            : null,
        allocationStatus: 'pending_authorisation',
        deliveryState: (input.deliveryState ?? 'approved_not_yet_allocated'),
        essentialServicesProtected: true,
        notes: input.notes?.trim() ?? null,
        createdBy: actorSubject,
        isSynthetic: input.isSynthetic ?? false,
      },
      include: ALLOCATION_INCLUDE,
    });
  }

  async authoriseBenefitAllocation(
    tx: TenantTx,
    input: AuthoriseBenefitAllocationRepoInput,
  ): Promise<BenefitAllocationWithRelations> {
    const existing = await tx.db.benefitAllocation.findFirst({
      where: { municipalityId: tx.tenantId, id: input.allocationId },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `BenefitAllocation "${input.allocationId}" was not found in this municipality.`,
      );
    }
    if (existing.allocationStatus !== 'pending_authorisation') {
      throw new IndigentInvalidStateError(
        `BenefitAllocation "${existing.allocationRef}" is in status "${existing.allocationStatus}" and cannot be authorised.`,
      );
    }
    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `BenefitAllocation "${existing.allocationRef}" version mismatch (expected ${String(input.expectedVersion)}, found ${String(existing.version)}).`,
      );
    }

    const sod = validateActorIndependence(existing.createdBy, input.authorisedBy, 'benefit allocation');
    if (!sod.valid) {
      throw new IndigentBenefitsSodError(
        sod.error ??
          'Segregation of Duties violation: the officer who prepared a benefit allocation cannot authorise it.',
      );
    }

    return tx.db.benefitAllocation.update({
      where: { id: existing.id },
      data: {
        allocationStatus: 'active',
        ...(input.deliveryState ? { deliveryState: input.deliveryState } : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() ?? null } : {}),
        authorisedBy: input.authorisedBy,
        authorisedAt: new Date(),
        essentialServicesProtected: true,
        version: { increment: 1 },
      },
      include: ALLOCATION_INCLUDE,
    });
  }

  async updateBenefitAllocationStatus(
    tx: TenantTx,
    input: UpdateBenefitAllocationStatusRepoInput,
  ): Promise<BenefitAllocationWithRelations> {
    const existing = await tx.db.benefitAllocation.findFirst({
      where: { municipalityId: tx.tenantId, id: input.allocationId },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `BenefitAllocation "${input.allocationId}" was not found in this municipality.`,
      );
    }
    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `BenefitAllocation "${existing.allocationRef}" version mismatch (expected ${String(input.expectedVersion)}, found ${String(existing.version)}).`,
      );
    }

    if (input.targetStatus && input.targetStatus !== existing.allocationStatus) {
      const check = validateBenefitAllocationStatusChange({
        currentStatus: existing.allocationStatus,
        targetStatus: input.targetStatus,
        reason: input.reason,
      });
      if (!check.valid) {
        throw new IndigentInvalidStateError(check.errors.join(' '));
      }
    } else if (input.reason.trim().length < 5) {
      throw new IndigentInvalidStateError(
        'A documented reason of at least 5 characters is required for allocation updates.',
      );
    }

    return tx.db.benefitAllocation.update({
      where: { id: existing.id },
      data: {
        ...(input.targetStatus
          ? { allocationStatus: input.targetStatus }
          : {}),
        ...(input.deliveryState
          ? { deliveryState: input.deliveryState }
          : {}),
        statusReason: input.reason.trim(),
        essentialServicesProtected: true,
        version: { increment: 1 },
      },
      include: ALLOCATION_INCLUDE,
    });
  }

  async linkBenefitAllocationAccountMeter(
    tx: TenantTx,
    input: LinkBenefitAllocationAccountMeterRepoInput,
  ): Promise<BenefitAllocationWithRelations> {
    const existing = await tx.db.benefitAllocation.findFirst({
      where: { municipalityId: tx.tenantId, id: input.allocationId },
      include: { registration: true },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `BenefitAllocation "${input.allocationId}" was not found in this municipality.`,
      );
    }
    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `BenefitAllocation "${existing.allocationRef}" version mismatch (expected ${String(input.expectedVersion)}, found ${String(existing.version)}).`,
      );
    }

    const nextMode = (input.associationMode ?? existing.associationMode);
    const nextAccountId =
      input.customerAccountId !== undefined ? input.customerAccountId : existing.customerAccountId;
    const nextAccountRef =
      input.municipalAccountRef !== undefined
        ? input.municipalAccountRef?.trim() ?? null
        : existing.municipalAccountRef;
    const nextMeterId = input.meterId !== undefined ? input.meterId : existing.meterId;
    const nextMeterRef =
      input.meterNumberRef !== undefined
        ? input.meterNumberRef?.trim() ?? null
        : existing.meterNumberRef;
    const nextCommunalRef =
      input.communalPointRef !== undefined
        ? input.communalPointRef?.trim() ?? null
        : existing.communalPointRef;

    if (nextAccountId) {
      const account = await tx.db.customerAccount.findFirst({
        where: { municipalityId: tx.tenantId, id: nextAccountId },
      });
      if (!account) {
        throw new IndigentEntityNotFoundError(
          `CustomerAccount "${nextAccountId}" was not found in this municipality.`,
        );
      }
    }
    if (nextMeterId) {
      const meter = await tx.db.meter.findFirst({
        where: { municipalityId: tx.tenantId, id: nextMeterId },
      });
      if (!meter) {
        throw new IndigentEntityNotFoundError(
          `Meter "${nextMeterId}" was not found in this municipality.`,
        );
      }
    }

    if (nextMode === 'direct_municipal_account' && !nextAccountId && !nextAccountRef) {
      throw new IndigentInvalidStateError(
        'direct_municipal_account requires either customerAccountId or municipalAccountRef.',
      );
    }
    if (nextMode === 'prepaid_electricity_meter' && !nextMeterId && !nextMeterRef) {
      throw new IndigentInvalidStateError(
        'prepaid_electricity_meter requires either meterId or meterNumberRef.',
      );
    }
    if (nextMode === 'shared_or_communal_meter' && !nextMeterId && !nextMeterRef && !nextCommunalRef) {
      throw new IndigentInvalidStateError(
        'shared_or_communal_meter requires meterId, meterNumberRef, or communalPointRef.',
      );
    }

    return tx.db.benefitAllocation.update({
      where: { id: existing.id },
      data: {
        associationMode: nextMode,
        customerAccountId: nextAccountId ?? null,
        municipalAccountRef: nextAccountRef,
        meterId: nextMeterId ?? null,
        meterNumberRef: nextMeterRef,
        communalPointRef: nextCommunalRef,
        version: { increment: 1 },
      },
      include: ALLOCATION_INCLUDE,
    });
  }

  async listDebtReliefApplications(
    tx: TenantTx,
    opts: {
      registrationId?: string;
      beneficiaryId?: string;
      status?: DebtReliefStatusCode;
      cursor?: string;
      first?: number;
    } = {},
  ): Promise<{
    nodes: DebtReliefApplicationWithRelations[];
    hasNextPage: boolean;
    nextCursor: string | null;
    totalCount: number;
  }> {
    const limit = Math.max(1, Math.min(opts.first ?? 50, 100));
    const afterId = decodeCursorId(opts.cursor);

    const where: Prisma.DebtReliefApplicationWhereInput = {
      municipalityId: tx.tenantId,
      ...(opts.registrationId ? { registrationId: opts.registrationId } : {}),
      ...(opts.beneficiaryId ? { beneficiaryId: opts.beneficiaryId } : {}),
      ...(opts.status ? { status: opts.status } : {}),
    };

    const totalCount = await tx.db.debtReliefApplication.count({ where });
    const rows = await tx.db.debtReliefApplication.findMany({
      where,
      include: DEBT_RELIEF_INCLUDE,
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > limit;
    const nodes = hasNextPage ? rows.slice(0, limit) : rows;
    const last = nodes.at(-1);
    return {
      nodes,
      hasNextPage,
      nextCursor: hasNextPage && last ? encodeCursorId(last.id) : null,
      totalCount,
    };
  }

  async createDebtReliefApplication(
    tx: TenantTx,
    input: CreateDebtReliefApplicationRepoInput,
    actorSubject: string,
  ): Promise<DebtReliefApplicationWithRelations> {
    const registration = await tx.db.indigentRegistration.findFirst({
      where: { municipalityId: tx.tenantId, id: input.registrationId },
    });
    if (!registration) {
      throw new IndigentEntityNotFoundError(
        `IndigentRegistration "${input.registrationId}" was not found in this municipality.`,
      );
    }

    if (input.customerAccountId) {
      const account = await tx.db.customerAccount.findFirst({
        where: { municipalityId: tx.tenantId, id: input.customerAccountId },
      });
      if (!account) {
        throw new IndigentEntityNotFoundError(
          `CustomerAccount "${input.customerAccountId}" was not found in this municipality.`,
        );
      }
    }

    const validation = validateDebtReliefSubmission({
      registrationStatus: registration.status,
      arrearsBalanceAsOfZar: input.arrearsBalanceAsOfZar,
      requestedWriteOffZar: input.requestedWriteOffZar,
      writeOffConditionSummary: input.writeOffConditionSummary,
    });
    if (!validation.valid) {
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    const debtReliefRef = input.debtReliefRef.trim().toUpperCase();
    const existing = await tx.db.debtReliefApplication.findUnique({
      where: { municipalityId_debtReliefRef: { municipalityId: tx.tenantId, debtReliefRef } },
    });
    if (existing) {
      throw new IndigentInvalidStateError(
        `DebtReliefApplication reference "${debtReliefRef}" already exists in this municipality.`,
      );
    }

    return tx.db.debtReliefApplication.create({
      data: {
        municipalityId: tx.tenantId,
        debtReliefRef,
        registrationId: registration.id,
        beneficiaryId: registration.beneficiaryId,
        householdId: registration.householdId,
        policyVersionId: registration.policyVersionId,
        customerAccountId: input.customerAccountId ?? null,
        municipalAccountRef: input.municipalAccountRef?.trim() ?? null,
        arrearsBalanceAsOfZar: new Prisma.Decimal(validation.arrearsBalanceAsOfZar),
        requestedWriteOffZar: new Prisma.Decimal(validation.requestedWriteOffZar),
        approvedWriteOffZar: null,
        verifiedAppliedZar: null,
        writeOffConditionSummary: input.writeOffConditionSummary.trim(),
        requiresExternalErpExecution: true,
        councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
        supportingDocumentIds: input.supportingDocumentIds ?? [],
        status: 'submitted',
        submittedBy: actorSubject,
        isSynthetic: input.isSynthetic ?? false,
      },
      include: DEBT_RELIEF_INCLUDE,
    });
  }

  async decideDebtReliefApplication(
    tx: TenantTx,
    input: DecideDebtReliefApplicationRepoInput,
  ): Promise<DebtReliefApplicationWithRelations> {
    const existing = await tx.db.debtReliefApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.debtReliefApplicationId },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `DebtReliefApplication "${input.debtReliefApplicationId}" was not found in this municipality.`,
      );
    }
    if (existing.status !== 'submitted' && existing.status !== 'under_review') {
      throw new IndigentInvalidStateError(
        `DebtReliefApplication "${existing.debtReliefRef}" is in status "${existing.status}" and cannot be decided.`,
      );
    }
    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `DebtReliefApplication "${existing.debtReliefRef}" version mismatch (expected ${String(input.expectedVersion)}, found ${String(existing.version)}).`,
      );
    }

    const validation = validateDebtReliefDecision({
      debtReliefRef: existing.debtReliefRef,
      submittedBy: existing.submittedBy,
      decidedBy: input.decidedBy,
      outcome: input.outcome,
      requestedWriteOffZar: existing.requestedWriteOffZar.toString(),
      approvedWriteOffZar: input.approvedWriteOffZar ?? null,
      decisionNote: input.decisionNote,
    });
    if (!validation.valid) {
      if (validation.sodViolation) {
        throw new IndigentBenefitsSodError(validation.errors.join(' '));
      }
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    return tx.db.debtReliefApplication.update({
      where: { id: existing.id },
      data: {
        status: input.outcome,
        approvedWriteOffZar:
          validation.approvedWriteOffZar !== null
            ? new Prisma.Decimal(validation.approvedWriteOffZar)
            : null,
        verifiedAppliedZar: null,
        requiresExternalErpExecution: true,
        decidedBy: input.decidedBy,
        decidedAt: new Date(),
        decisionNote: input.decisionNote.trim(),
        decisionSnapshotSha256: validation.decisionSnapshotSha256,
        version: { increment: 1 },
      },
      include: DEBT_RELIEF_INCLUDE,
    });
  }

  async confirmDebtReliefApplied(
    tx: TenantTx,
    input: ConfirmDebtReliefAppliedRepoInput,
  ): Promise<DebtReliefApplicationWithRelations> {
    const existing = await tx.db.debtReliefApplication.findFirst({
      where: { municipalityId: tx.tenantId, id: input.debtReliefApplicationId },
    });
    if (!existing) {
      throw new IndigentEntityNotFoundError(
        `DebtReliefApplication "${input.debtReliefApplicationId}" was not found in this municipality.`,
      );
    }
    if (existing.status !== 'approved_for_erp_instruction' || existing.approvedWriteOffZar === null || !existing.decidedBy) {
      throw new IndigentInvalidStateError(
        `DebtReliefApplication "${existing.debtReliefRef}" must be in "approved_for_erp_instruction" status before confirming ERP application.`,
      );
    }
    if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
      throw new IndigentConcurrencyError(
        `DebtReliefApplication "${existing.debtReliefRef}" version mismatch (expected ${String(input.expectedVersion)}, found ${String(existing.version)}).`,
      );
    }

    const validation = validateDebtReliefApplicationConfirmation({
      approvedWriteOffZar: existing.approvedWriteOffZar.toString(),
      verifiedAppliedZar: input.verifiedAppliedZar,
      decidedBy: existing.decidedBy,
      verifiedBy: input.verifiedBy,
      erpJournalRef: input.erpJournalRef,
      verificationNote: input.verificationNote,
    });
    if (!validation.valid) {
      if (validation.sodViolation) {
        throw new IndigentBenefitsSodError(validation.errors.join(' '));
      }
      throw new IndigentInvalidStateError(validation.errors.join(' '));
    }

    return tx.db.debtReliefApplication.update({
      where: { id: existing.id },
      data: {
        status: 'verified_applied',
        verifiedAppliedZar: new Prisma.Decimal(validation.verifiedAppliedZar),
        erpJournalRef: input.erpJournalRef.trim(),
        verifiedBy: input.verifiedBy,
        verifiedAt: new Date(),
        verificationNote: input.verificationNote.trim(),
        requiresExternalErpExecution: true,
        version: { increment: 1 },
      },
      include: DEBT_RELIEF_INCLUDE,
    });
  }

  async importSyntheticIndigentSprint10(
    tx: TenantTx,
    dataset: SyntheticIndigentSprint10Dataset,
    actorSubject = 'seed-indigent-s10',
  ): Promise<SyntheticIndigentSprint10ImportSummary> {
    let benefitTypesImported = 0;
    let benefitTypesSkipped = 0;
    let benefitPackagesImported = 0;
    let benefitPackagesSkipped = 0;
    let allocationsImported = 0;
    let allocationsSkipped = 0;
    let debtReliefImported = 0;
    let debtReliefSkipped = 0;

    // 1. Seed C9-labelled demonstration BenefitTypes (idempotent by code)
    const typeByCode = new Map<string, BenefitType>();
    for (const bt of dataset.benefitTypes) {
      const code = bt.code.trim().toUpperCase();
      const existing = await tx.db.benefitType.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      });
      if (existing) {
        typeByCode.set(code, existing);
        benefitTypesSkipped += 1;
      } else {
        const created = await this.upsertBenefitType(
          tx,
          {
            code,
            name: bt.name,
            category: bt.category,
            unitType: bt.unitType,
            monthlyQuantityAllowance: bt.monthlyQuantityAllowance,
            monthlySubsidyCapZar: bt.monthlySubsidyCapZar,
            ratesRebatePercentage: bt.ratesRebatePercentage,
            supportsAccountlessHouseholds: bt.supportsAccountlessHouseholds,
            description: bt.description,
            isDemonstrationSchedule: true,
            isActive: true,
            isSynthetic: true,
          },
          actorSubject,
        );
        typeByCode.set(code, created);
        benefitTypesImported += 1;
      }
    }

    // 2. Locate canonical approved IndigentPolicyVersion (from Sprint 7) deterministically
    const canonicalPolicy = await tx.db.indigentPolicy.findUnique({
      where: {
        municipalityId_code: {
          municipalityId: tx.tenantId,
          code: `POL-${dataset.metroCode}-IND-2627`,
        },
      },
    });
    const policyVersion =
      (canonicalPolicy
        ? await tx.db.indigentPolicyVersion.findFirst({
            where: {
              municipalityId: tx.tenantId,
              indigentPolicyId: canonicalPolicy.id,
              status: 'approved',
            },
            orderBy: [{ versionNumber: 'asc' }, { id: 'asc' }],
          })
        : null) ??
      (await tx.db.indigentPolicyVersion.findFirst({
        where: { municipalityId: tx.tenantId, status: 'approved' },
        orderBy: [{ effectiveFrom: 'desc' }, { id: 'asc' }],
      }));
    if (!policyVersion) {
      return {
        metroCode: dataset.metroCode,
        benefitTypesImported,
        benefitTypesSkipped,
        benefitPackagesImported,
        benefitPackagesSkipped,
        allocationsImported,
        allocationsSkipped,
        debtReliefImported,
        debtReliefSkipped,
        isSynthetic: true,
      };
    }

    // 3. Seed BenefitPackages (idempotent by municipalityId + packageCode)
    const packageByCode = new Map<string, BenefitPackage>();
    for (const pkg of dataset.benefitPackages) {
      const packageCode = pkg.packageCode.trim().toUpperCase();
      const existing = await tx.db.benefitPackage.findFirst({
        where: {
          municipalityId: tx.tenantId,
          packageCode,
        },
        orderBy: [{ createdAt: 'asc' }],
      });
      if (existing) {
        packageByCode.set(packageCode, existing);
        benefitPackagesSkipped += 1;
      } else {
        const created = await this.upsertBenefitPackage(
          tx,
          {
            policyVersionId: policyVersion.id,
            packageCode,
            name: pkg.name,
            eligibilityTier: pkg.eligibilityTier,
            supportsAccountlessHouseholds: pkg.supportsAccountlessHouseholds,
            entitlements: pkg.entitlements,
            description: pkg.description,
            isDemonstrationPackage: true,
            isActive: true,
            isSynthetic: true,
          },
          actorSubject,
        );
        packageByCode.set(packageCode, created);
        benefitPackagesImported += 1;
      }
    }

    // 4. Seed BenefitAllocations (linked to Sprint 9 registrations; optional Revenue account/meter linkage)
    for (const alloc of dataset.allocations) {
      const allocationRef = alloc.allocationRef.trim().toUpperCase();
      const existing = await tx.db.benefitAllocation.findUnique({
        where: {
          municipalityId_allocationRef: { municipalityId: tx.tenantId, allocationRef },
        },
      });
      if (existing) {
        allocationsSkipped += 1;
        continue;
      }

      const registration = await tx.db.indigentRegistration.findUnique({
        where: {
          municipalityId_registrationRef: {
            municipalityId: tx.tenantId,
            registrationRef: alloc.registrationRef,
          },
        },
      });
      const pkg = packageByCode.get(alloc.packageCode.trim().toUpperCase());
      const bt = typeByCode.get(alloc.benefitTypeCode.trim().toUpperCase());
      if (!registration || !pkg || !bt) {
        continue;
      }

      // Optionally resolve CustomerAccount / Meter if M360 Revenue synthetic records exist (never required!)
      const customerAccount = alloc.municipalAccountRef
        ? await tx.db.customerAccount.findFirst({
            where: { municipalityId: tx.tenantId, accountNumber: alloc.municipalAccountRef },
          })
        : null;
      const meter = alloc.meterNumberRef
        ? await tx.db.meter.findFirst({
            where: { municipalityId: tx.tenantId, meterNumber: alloc.meterNumberRef },
          })
        : null;

      const created = await this.createBenefitAllocation(
        tx,
        {
          registrationId: registration.id,
          benefitPackageId: pkg.id,
          benefitTypeId: bt.id,
          allocationRef,
          associationMode: alloc.associationMode,
          customerAccountId: customerAccount?.id ?? null,
          municipalAccountRef: alloc.municipalAccountRef,
          meterId: meter?.id ?? null,
          meterNumberRef: alloc.meterNumberRef,
          communalPointRef: alloc.communalPointRef,
          allocatedMonthlyQuantity: alloc.allocatedMonthlyQuantity,
          allocatedMonthlyValueZar: alloc.allocatedMonthlyValueZar,
          effectiveFrom: alloc.effectiveFrom,
          effectiveTo: alloc.effectiveTo,
          deliveryState: alloc.deliveryState,
          notes: alloc.notes,
          isSynthetic: true,
        },
        alloc.createdBy,
      );

      if (alloc.authorisedBy) {
        await this.authoriseBenefitAllocation(tx, {
          allocationId: created.id,
          authorisedBy: alloc.authorisedBy,
          deliveryState: alloc.deliveryState,
        });
      }
      allocationsImported += 1;
    }

    // 5. Seed DebtReliefApplications (C3 read-only ERP instruction + C5 separation)
    for (const dr of dataset.debtReliefApplications) {
      const debtReliefRef = dr.debtReliefRef.trim().toUpperCase();
      const existing = await tx.db.debtReliefApplication.findUnique({
        where: { municipalityId_debtReliefRef: { municipalityId: tx.tenantId, debtReliefRef } },
      });
      if (existing) {
        debtReliefSkipped += 1;
        continue;
      }

      const registration = await tx.db.indigentRegistration.findUnique({
        where: {
          municipalityId_registrationRef: {
            municipalityId: tx.tenantId,
            registrationRef: dr.registrationRef,
          },
        },
      });
      if (!registration) continue;

      const customerAccount = dr.municipalAccountRef
        ? await tx.db.customerAccount.findFirst({
            where: { municipalityId: tx.tenantId, accountNumber: dr.municipalAccountRef },
          })
        : null;

      const created = await this.createDebtReliefApplication(
        tx,
        {
          registrationId: registration.id,
          debtReliefRef,
          customerAccountId: customerAccount?.id ?? null,
          municipalAccountRef: dr.municipalAccountRef,
          arrearsBalanceAsOfZar: dr.arrearsBalanceAsOfZar,
          requestedWriteOffZar: dr.requestedWriteOffZar,
          writeOffConditionSummary: dr.writeOffConditionSummary,
          isSynthetic: true,
        },
        dr.submittedBy,
      );

      if (dr.decision) {
        await this.decideDebtReliefApplication(tx, {
          debtReliefApplicationId: created.id,
          outcome: dr.decision.outcome,
          approvedWriteOffZar: dr.decision.approvedWriteOffZar,
          decisionNote: dr.decision.decisionNote,
          decidedBy: dr.decision.decidedBy,
        });
      }
      debtReliefImported += 1;
    }

    return {
      metroCode: dataset.metroCode,
      benefitTypesImported,
      benefitTypesSkipped,
      benefitPackagesImported,
      benefitPackagesSkipped,
      allocationsImported,
      allocationsSkipped,
      debtReliefImported,
      debtReliefSkipped,
      isSynthetic: true,
    };
  }
}
