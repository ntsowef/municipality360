import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';

import type {
  BenefitAllocationStatusCode,
  BenefitAssociationModeCode,
  BenefitPackageItem,
} from './benefits-types.js';
import type { IndigentRegistrationStatusCode } from './lifecycle-types.js';

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

function sha256Hex(payload: unknown): string {
  return createHash('sha256').update(canonicalStringify(payload)).digest('hex');
}

function parseIsoDateUtc(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date "${isoDate}": expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    throw new Error(`Calendar date "${isoDate}" does not exist.`);
  }
  return dt;
}

export interface C9ScheduleGovernanceResult {
  valid: boolean;
  c9Violation: boolean;
  errors: string[];
}

/**
 * Validates `AGENTS.md` C9 honesty & exact Decimal bounds for a `BenefitType` schedule.
 * Production schedules (`isDemonstrationSchedule = false`) MUST cite a Council resolution reference.
 */
export function validateBenefitTypeSchedule(input: {
  monthlyQuantityAllowance?: string | null;
  monthlySubsidyCapZar?: string | null;
  ratesRebatePercentage?: string | null;
  isDemonstrationSchedule: boolean;
  councilResolutionRef?: string | null;
}): C9ScheduleGovernanceResult {
  const errors: string[] = [];
  let c9Violation = false;

  if (
    !input.isDemonstrationSchedule &&
    (!input.councilResolutionRef || input.councilResolutionRef.trim().length < 3)
  ) {
    c9Violation = true;
    errors.push(
      'C9 regulatory guard: non-demonstration municipal benefit schedules require a verified councilResolutionRef (>= 3 chars).',
    );
  }

  if (input.monthlyQuantityAllowance !== undefined && input.monthlyQuantityAllowance !== null) {
    const qty = new Decimal(input.monthlyQuantityAllowance);
    if (qty.lt(ZERO)) errors.push('monthlyQuantityAllowance cannot be negative.');
  }

  if (input.monthlySubsidyCapZar !== undefined && input.monthlySubsidyCapZar !== null) {
    const cap = new Decimal(input.monthlySubsidyCapZar);
    if (cap.lt(ZERO)) errors.push('monthlySubsidyCapZar cannot be negative.');
  }

  if (input.ratesRebatePercentage !== undefined && input.ratesRebatePercentage !== null) {
    const pct = new Decimal(input.ratesRebatePercentage);
    if (pct.lt(ZERO) || pct.gt(HUNDRED)) {
      errors.push('ratesRebatePercentage must be between 0.00 and 100.00.');
    }
  }

  return { valid: errors.length === 0, c9Violation, errors };
}

/** Computes a deterministic SHA-256 snapshot hash for an immutable BenefitPackage schedule. */
export function computeBenefitPackageSnapshotHash(input: {
  packageCode: string;
  policyVersionId: string;
  eligibilityTier: string;
  supportsAccountlessHouseholds: boolean;
  entitlements: readonly BenefitPackageItem[];
  councilResolutionRef?: string | null;
  isDemonstrationPackage: boolean;
}): string {
  const sortedEntitlements = [...input.entitlements].sort((a, b) =>
    a.benefitTypeCode.localeCompare(b.benefitTypeCode),
  );
  return sha256Hex({
    packageCode: input.packageCode.trim().toUpperCase(),
    policyVersionId: input.policyVersionId,
    eligibilityTier: input.eligibilityTier.trim(),
    supportsAccountlessHouseholds: input.supportsAccountlessHouseholds,
    entitlements: sortedEntitlements,
    councilResolutionRef: input.councilResolutionRef?.trim() ?? null,
    isDemonstrationPackage: input.isDemonstrationPackage,
  });
}

/** Validates C9 governance & entitlement completeness for a BenefitPackage. */
export function validateBenefitPackageGovernance(input: {
  packageCode: string;
  policyVersionId: string;
  eligibilityTier: string;
  supportsAccountlessHouseholds: boolean;
  entitlements: readonly BenefitPackageItem[];
  councilResolutionRef?: string | null;
  isDemonstrationPackage: boolean;
}): C9ScheduleGovernanceResult & { packageSnapshotSha256: string } {
  const errors: string[] = [];
  let c9Violation = false;

  if (
    !input.isDemonstrationPackage &&
    (!input.councilResolutionRef || input.councilResolutionRef.trim().length < 3)
  ) {
    c9Violation = true;
    errors.push(
      'C9 regulatory guard: non-demonstration benefit packages require a verified councilResolutionRef (>= 3 chars).',
    );
  }

  if (input.entitlements.length === 0) {
    errors.push('BenefitPackage must include at least one benefit entitlement.');
  }

  const seenCodes = new Set<string>();
  for (const item of input.entitlements) {
    const code = item.benefitTypeCode.trim().toUpperCase();
    if (seenCodes.has(code)) {
      errors.push(`Duplicate benefitTypeCode "${code}" inside BenefitPackage.`);
    }
    seenCodes.add(code);
    if (item.ratesRebatePctOverride) {
      const pct = new Decimal(item.ratesRebatePctOverride);
      if (pct.lt(ZERO) || pct.gt(HUNDRED)) {
        errors.push(`Benefit "${code}" ratesRebatePctOverride must be between 0 and 100.`);
      }
    }
  }

  const packageSnapshotSha256 = computeBenefitPackageSnapshotHash(input);
  return { valid: errors.length === 0, c9Violation, errors, packageSnapshotSha256 };
}

const ALLOCATABLE_REGISTRATION_STATUSES = new Set<IndigentRegistrationStatusCode>([
  'active',
  'renewal_due',
  'reinstated_on_appeal',
]);

export interface BenefitAllocationValidationResult {
  valid: boolean;
  errors: string[];
  allocatedMonthlyQuantity: string | null;
  allocatedMonthlyValueZar: string | null;
  essentialServicesProtected: true;
}

/**
 * Validates creating a beneficiary BenefitAllocation, enforcing active registration eligibility,
 * effective window bounds, flexible account/meter/communal/informal association rules (Phase 4 §8),
 * exact Decimal precision (`NULL != 0`), and C4 non-disconnection protection.
 */
export function validateBenefitAllocation(input: {
  registrationStatus: IndigentRegistrationStatusCode;
  registrationEffectiveFrom: string;
  registrationEffectiveTo: string;
  effectiveFrom: string;
  effectiveTo: string;
  associationMode: BenefitAssociationModeCode;
  customerAccountId?: string | null;
  meterId?: string | null;
  municipalAccountRef?: string | null;
  meterNumberRef?: string | null;
  communalPointRef?: string | null;
  allocatedMonthlyQuantity?: string | null;
  allocatedMonthlyValueZar?: string | null;
}): BenefitAllocationValidationResult {
  const errors: string[] = [];

  if (!ALLOCATABLE_REGISTRATION_STATUSES.has(input.registrationStatus)) {
    errors.push(
      `Cannot allocate new benefits to registration in status "${input.registrationStatus}"; registration must be active, renewal_due, or reinstated_on_appeal.`,
    );
  }

  const regStart = parseIsoDateUtc(input.registrationEffectiveFrom);
  const regEnd = parseIsoDateUtc(input.registrationEffectiveTo);
  const allocStart = parseIsoDateUtc(input.effectiveFrom);
  const allocEnd = parseIsoDateUtc(input.effectiveTo);

  if (allocEnd.getTime() <= allocStart.getTime()) {
    errors.push('Benefit allocation effectiveTo must be strictly after effectiveFrom.');
  }
  if (allocStart.getTime() < regStart.getTime() || allocEnd.getTime() > regEnd.getTime()) {
    errors.push(
      `Benefit allocation window [${input.effectiveFrom}, ${input.effectiveTo}] must fall within registration window [${input.registrationEffectiveFrom}, ${input.registrationEffectiveTo}].`,
    );
  }

  if (
    input.associationMode === 'direct_municipal_account' &&
    !input.customerAccountId &&
    (!input.municipalAccountRef || !input.municipalAccountRef.trim())
  ) {
    errors.push(
      'direct_municipal_account allocations require either customerAccountId or municipalAccountRef.',
    );
  }
  if (
    input.associationMode === 'prepaid_electricity_meter' &&
    !input.meterId &&
    (!input.meterNumberRef || !input.meterNumberRef.trim())
  ) {
    errors.push('prepaid_electricity_meter allocations require either meterId or meterNumberRef.');
  }
  if (
    input.associationMode === 'shared_or_communal_meter' &&
    !input.meterId &&
    (!input.meterNumberRef || !input.meterNumberRef.trim()) &&
    (!input.communalPointRef || !input.communalPointRef.trim())
  ) {
    errors.push(
      'shared_or_communal_meter allocations require meterId, meterNumberRef, or communalPointRef (e.g. standpipe or communal meter reference).',
    );
  }

  let formattedQty: string | null = null;
  if (input.allocatedMonthlyQuantity !== undefined && input.allocatedMonthlyQuantity !== null) {
    const qty = new Decimal(input.allocatedMonthlyQuantity);
    if (qty.lt(ZERO)) {
      errors.push('allocatedMonthlyQuantity cannot be negative.');
    } else {
      formattedQty = qty.toFixed(4);
    }
  }

  let formattedVal: string | null = null;
  if (input.allocatedMonthlyValueZar !== undefined && input.allocatedMonthlyValueZar !== null) {
    const val = new Decimal(input.allocatedMonthlyValueZar);
    if (val.lt(ZERO)) {
      errors.push('allocatedMonthlyValueZar cannot be negative.');
    } else {
      formattedVal = val.toFixed(2);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    allocatedMonthlyQuantity: formattedQty,
    allocatedMonthlyValueZar: formattedVal,
    essentialServicesProtected: true,
  };
}

const ALLOWED_ALLOCATION_STATUS_TRANSITIONS: Record<
  BenefitAllocationStatusCode,
  readonly BenefitAllocationStatusCode[]
> = {
  pending_authorisation: ['active', 'revoked'],
  active: ['suspended', 'expired', 'revoked'],
  suspended: ['active', 'revoked'],
  expired: [],
  revoked: [],
};

/** Validates authorised status changes on a BenefitAllocation while enforcing C4 non-disconnection. */
export function validateBenefitAllocationStatusChange(input: {
  currentStatus: BenefitAllocationStatusCode;
  targetStatus: BenefitAllocationStatusCode;
  reason: string;
}): { valid: boolean; errors: string[]; essentialServicesProtected: true } {
  const errors: string[] = [];
  const allowed = ALLOWED_ALLOCATION_STATUS_TRANSITIONS[input.currentStatus];
  if (!allowed.includes(input.targetStatus)) {
    errors.push(
      `Benefit allocation cannot transition from "${input.currentStatus}" to "${input.targetStatus}".`,
    );
  }
  if (input.reason.trim().length < 5) {
    errors.push('A documented reason of at least 5 characters is required for allocation status updates.');
  }
  return { valid: errors.length === 0, errors, essentialServicesProtected: true };
}

export interface DebtReliefSubmissionValidationResult {
  valid: boolean;
  errors: string[];
  arrearsBalanceAsOfZar: string;
  requestedWriteOffZar: string;
  requiresExternalErpExecution: true;
}

/**
 * Validates submitting an indigent DebtReliefApplication with exact Decimal.js bounds
 * and C3 read-only protection (`requiresExternalErpExecution = true` — never auto-writes to ERP).
 */
export function validateDebtReliefSubmission(input: {
  registrationStatus: IndigentRegistrationStatusCode;
  arrearsBalanceAsOfZar: string;
  requestedWriteOffZar: string;
  writeOffConditionSummary: string;
}): DebtReliefSubmissionValidationResult {
  const errors: string[] = [];
  if (!ALLOCATABLE_REGISTRATION_STATUSES.has(input.registrationStatus)) {
    errors.push(
      `Debt relief applications require an active, renewal_due, or appeal-reinstated registration (current: "${input.registrationStatus}").`,
    );
  }

  const arrears = new Decimal(input.arrearsBalanceAsOfZar);
  const requested = new Decimal(input.requestedWriteOffZar);

  if (arrears.lte(ZERO)) {
    errors.push('arrearsBalanceAsOfZar must be strictly greater than zero.');
  }
  if (requested.lte(ZERO)) {
    errors.push('requestedWriteOffZar must be strictly greater than zero.');
  }
  if (requested.gt(arrears)) {
    errors.push(
      `requestedWriteOffZar (R ${requested.toFixed(2)}) cannot exceed arrearsBalanceAsOfZar (R ${arrears.toFixed(2)}).`,
    );
  }
  if (input.writeOffConditionSummary.trim().length < 5) {
    errors.push('writeOffConditionSummary must be at least 5 characters.');
  }

  return {
    valid: errors.length === 0,
    errors,
    arrearsBalanceAsOfZar: arrears.toFixed(2),
    requestedWriteOffZar: requested.toFixed(2),
    requiresExternalErpExecution: true,
  };
}

export interface DebtReliefDecisionValidationResult {
  valid: boolean;
  sodViolation: boolean;
  errors: string[];
  approvedWriteOffZar: string | null;
  decisionSnapshotSha256: string;
  requiresExternalErpExecution: true;
}

/**
 * Validates authorised decision on a DebtReliefApplication enforcing maker != checker SoD,
 * exact Decimal bounds (`0 < approved <= requested`), C3 non-auto-write-back, and SHA-256 snapshot.
 */
export function validateDebtReliefDecision(input: {
  debtReliefRef: string;
  submittedBy: string;
  decidedBy: string;
  outcome: 'approved_for_erp_instruction' | 'declined';
  requestedWriteOffZar: string;
  approvedWriteOffZar?: string | null;
  decisionNote: string;
}): DebtReliefDecisionValidationResult {
  const errors: string[] = [];
  let sodViolation = false;

  const subNorm = input.submittedBy.trim().toLowerCase();
  const decNorm = input.decidedBy.trim().toLowerCase();
  if (!decNorm) {
    errors.push('Authorising decision officer subject is required.');
  } else if (subNorm === decNorm) {
    sodViolation = true;
    errors.push(
      'Segregation of Duties violation: the officer who submitted a debt relief application cannot decide its write-off approval.',
    );
  }

  const trimmedNote = input.decisionNote.trim();
  if (trimmedNote.length < 10) {
    errors.push('A decision rationale of at least 10 characters is required.');
  }

  let approvedFormatted: string | null = null;
  const requested = new Decimal(input.requestedWriteOffZar);
  if (input.outcome === 'approved_for_erp_instruction') {
    if (input.approvedWriteOffZar === undefined || input.approvedWriteOffZar === null) {
      errors.push('Approving debt relief requires an exact approvedWriteOffZar amount.');
    } else {
      const approved = new Decimal(input.approvedWriteOffZar);
      if (approved.lte(ZERO)) {
        errors.push('approvedWriteOffZar must be greater than zero.');
      } else if (approved.gt(requested)) {
        errors.push(
          `approvedWriteOffZar (R ${approved.toFixed(2)}) cannot exceed requestedWriteOffZar (R ${requested.toFixed(2)}).`,
        );
      } else {
        approvedFormatted = approved.toFixed(2);
      }
    }
  }

  const decisionSnapshotSha256 = sha256Hex({
    debtReliefRef: input.debtReliefRef,
    outcome: input.outcome,
    requestedWriteOffZar: requested.toFixed(2),
    approvedWriteOffZar: approvedFormatted,
    decisionNote: trimmedNote,
    decidedBy: decNorm,
    requiresExternalErpExecution: true,
  });

  return {
    valid: errors.length === 0,
    sodViolation,
    errors,
    approvedWriteOffZar: approvedFormatted,
    decisionSnapshotSha256,
    requiresExternalErpExecution: true,
  };
}

export interface DebtReliefConfirmationValidationResult {
  valid: boolean;
  sodViolation: boolean;
  errors: string[];
  verifiedAppliedZar: string;
}

/**
 * Validates independent verifier confirmation that an external municipal ERP executed the
 * approved debt relief instruction (`AGENTS.md` C3 & C5: verifiedAppliedZar is strictly separate
 * from requestedWriteOffZar and approvedWriteOffZar, and requires verifiedBy != decidedBy SoD).
 */
export function validateDebtReliefApplicationConfirmation(input: {
  decidedBy: string;
  verifiedBy: string;
  approvedWriteOffZar: string;
  verifiedAppliedZar: string;
  erpJournalRef: string;
  verificationNote: string;
}): DebtReliefConfirmationValidationResult {
  const errors: string[] = [];
  let sodViolation = false;

  const decNorm = input.decidedBy.trim().toLowerCase();
  const verNorm = input.verifiedBy.trim().toLowerCase();
  if (!verNorm) {
    errors.push('Independent verifier subject is required.');
  } else if (decNorm === verNorm) {
    sodViolation = true;
    errors.push(
      'Segregation of Duties violation: the officer who approved a debt relief instruction cannot independently verify its ERP execution.',
    );
  }

  const approved = new Decimal(input.approvedWriteOffZar);
  const applied = new Decimal(input.verifiedAppliedZar);
  if (applied.lt(ZERO) || applied.gt(approved)) {
    errors.push(
      `verifiedAppliedZar (R ${applied.toFixed(2)}) must be between R 0.00 and approvedWriteOffZar (R ${approved.toFixed(2)}).`,
    );
  }
  if (input.erpJournalRef.trim().length < 3) {
    errors.push('erpJournalRef (external municipal billing journal/batch reference) is required.');
  }
  if (input.verificationNote.trim().length < 5) {
    errors.push('verificationNote must be at least 5 characters.');
  }

  return {
    valid: errors.length === 0,
    sodViolation,
    errors,
    verifiedAppliedZar: applied.toFixed(2),
  };
}
