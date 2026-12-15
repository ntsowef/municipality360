import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';

import type {
  AppealDecisionOutcomeCode,
  ApplicationDecisionOutcomeCode,
  DeclineReasonCode,
  IndigentRegistrationStatusCode,
  ReassessmentTriggerTypeCode,
} from './lifecycle-types.js';
import type { IndigentApplicationStatusCode } from './types.js';

const ZERO = new Decimal(0);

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

function formatIsoDateUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addCalendarMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, normalizedMonth, Math.min(day, lastDayOfTargetMonth)));
}

function addDaysUtc(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export interface RegistrationValidityWindow {
  effectiveFrom: string;
  effectiveTo: string;
  renewalDueDate: string;
  registrationValidityMonths: number;
  renewalNoticeDays: number;
}

/**
 * Deterministically computes a beneficiary registration's effective window and renewal notice date
 * strictly from the pinned `IndigentPolicyVersion` parameters (`AGENTS.md` C1 — no hardcoded durations).
 */
export function computeRegistrationValidityWindow(input: {
  effectiveFrom: string;
  registrationValidityMonths: number;
  renewalNoticeDays: number;
}): RegistrationValidityWindow {
  if (!Number.isInteger(input.registrationValidityMonths) || input.registrationValidityMonths < 1) {
    throw new Error('registrationValidityMonths must be a positive integer.');
  }
  if (!Number.isInteger(input.renewalNoticeDays) || input.renewalNoticeDays < 1) {
    throw new Error('renewalNoticeDays must be a positive integer.');
  }
  const start = parseIsoDateUtc(input.effectiveFrom);
  // Inclusive annual window: e.g. 2026-07-01 + 12 months - 1 day = 2027-06-30
  const exclusiveEnd = addCalendarMonthsUtc(start, input.registrationValidityMonths);
  const inclusiveEnd = addDaysUtc(exclusiveEnd, -1);
  const rawRenewalDue = addDaysUtc(inclusiveEnd, -input.renewalNoticeDays);
  const renewalDue = rawRenewalDue.getTime() < start.getTime() ? start : rawRenewalDue;

  return {
    effectiveFrom: formatIsoDateUtc(start),
    effectiveTo: formatIsoDateUtc(inclusiveEnd),
    renewalDueDate: formatIsoDateUtc(renewalDue),
    registrationValidityMonths: input.registrationValidityMonths,
    renewalNoticeDays: input.renewalNoticeDays,
  };
}

export interface RegistrationExpiryEvaluation {
  derivedStatus: IndigentRegistrationStatusCode;
  daysUntilExpiry: number;
  isExpired: boolean;
  isRenewalDue: boolean;
  /** C4 guarantee: registration expiry NEVER initiates automatic water or electricity disconnection. */
  essentialServicesProtected: true;
  automaticDisconnectionProhibited: true;
}

/**
 * Evaluates whether a registration is active, approaching renewal, or expired as of a given UTC date
 * (Phase 4 §19 Scenario #14). Preserves explicit suspended/deregistered statuses and guarantees non-disconnection.
 */
export function evaluateRegistrationExpiryStatus(input: {
  currentStatus: IndigentRegistrationStatusCode;
  effectiveTo: string;
  renewalDueDate: string;
  asOfDate: string;
}): RegistrationExpiryEvaluation {
  const end = parseIsoDateUtc(input.effectiveTo);
  const renewalDue = parseIsoDateUtc(input.renewalDueDate);
  const asOf = parseIsoDateUtc(input.asOfDate);
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysUntilExpiry = Math.floor((end.getTime() - asOf.getTime()) / msPerDay);

  if (input.currentStatus === 'suspended' || input.currentStatus === 'deregistered') {
    return {
      derivedStatus: input.currentStatus,
      daysUntilExpiry,
      isExpired: daysUntilExpiry < 0,
      isRenewalDue: false,
      essentialServicesProtected: true,
      automaticDisconnectionProhibited: true,
    };
  }

  if (daysUntilExpiry < 0) {
    return {
      derivedStatus: 'expired',
      daysUntilExpiry,
      isExpired: true,
      isRenewalDue: true,
      essentialServicesProtected: true,
      automaticDisconnectionProhibited: true,
    };
  }

  if (asOf.getTime() >= renewalDue.getTime()) {
    return {
      derivedStatus: 'renewal_due',
      daysUntilExpiry,
      isExpired: false,
      isRenewalDue: true,
      essentialServicesProtected: true,
      automaticDisconnectionProhibited: true,
    };
  }

  return {
    derivedStatus: input.currentStatus === 'reinstated_on_appeal' ? 'reinstated_on_appeal' : 'active',
    daysUntilExpiry,
    isExpired: false,
    isRenewalDue: false,
    essentialServicesProtected: true,
    automaticDisconnectionProhibited: true,
  };
}

export interface ApplicationDecisionValidationInput {
  applicationRef: string;
  currentStatus: IndigentApplicationStatusCode;
  createdBy: string;
  decidedBy: string;
  outcome: ApplicationDecisionOutcomeCode;
  declineReasonCode?: DeclineReasonCode | null;
  decisionNote: string;
  policySnapshotSha256: string;
  hasUnavailableExternalVerification?: boolean;
  hasConfirmedFieldVerification?: boolean;
}

export interface ApplicationDecisionValidationResult {
  valid: boolean;
  sodViolation: boolean;
  errors: string[];
  nextApplicationStatus: IndigentApplicationStatusCode;
  decisionSnapshotSha256: string;
  essentialServicesProtected: true;
}

const DECIDABLE_APPLICATION_STATUSES = new Set<IndigentApplicationStatusCode>([
  'submitted',
  'document_verification',
  'household_assessment',
  'eligibility_assessment',
  'field_verification',
  'pending_review',
]);

/**
 * Validates an authorised human application decision (approve, decline, or request additional info),
 * enforcing Segregation of Duties, mandatory decline reason codes, and Scenario #16 continuity.
 */
export function validateApplicationDecision(
  input: ApplicationDecisionValidationInput,
): ApplicationDecisionValidationResult {
  const errors: string[] = [];
  let sodViolation = false;

  if (!DECIDABLE_APPLICATION_STATUSES.has(input.currentStatus)) {
    errors.push(
      `Application in status "${input.currentStatus}" cannot be decided directly; submit or re-open via appeal/reassessment first.`,
    );
  }

  const creatorNorm = input.createdBy.trim().toLowerCase();
  const deciderNorm = input.decidedBy.trim().toLowerCase();
  if (!deciderNorm) {
    errors.push('Authorising decision officer subject is required.');
  } else if (creatorNorm === deciderNorm) {
    sodViolation = true;
    errors.push(
      'Segregation of Duties violation: the officer who captured/created an indigent application cannot authorise its final decision.',
    );
  }

  const trimmedNote = input.decisionNote.trim();
  if (trimmedNote.length < 5) {
    errors.push('A decision rationale of at least 5 characters is required.');
  }

  if (input.outcome === 'declined') {
    if (!input.declineReasonCode) {
      errors.push('Declining an indigent application requires a structured declineReasonCode.');
    }
    if (trimmedNote.length < 10) {
      errors.push(
        'Declining an indigent application requires a detailed rationale of at least 10 characters.',
      );
    }
    if (
      input.hasUnavailableExternalVerification &&
      !input.hasConfirmedFieldVerification &&
      input.declineReasonCode === 'INCOMPLETE_AFTER_FOLLOW_UP'
    ) {
      errors.push(
        'Cannot decline an application as incomplete solely while external verification is unavailable without documented alternative/field verification follow-up (Phase 4 §9, Scenario #16).',
      );
    }
  }

  const nextApplicationStatus: IndigentApplicationStatusCode =
    input.outcome === 'approved'
      ? 'approved'
      : input.outcome === 'declined'
        ? 'declined'
        : 'additional_info_requested';

  const decisionSnapshotSha256 = sha256Hex({
    applicationRef: input.applicationRef,
    policySnapshotSha256: input.policySnapshotSha256,
    outcome: input.outcome,
    declineReasonCode: input.declineReasonCode ?? null,
    decisionNote: trimmedNote,
    decidedBy: deciderNorm,
  });

  return {
    valid: errors.length === 0,
    sodViolation,
    errors,
    nextApplicationStatus,
    decisionSnapshotSha256,
    essentialServicesProtected: true,
  };
}

const ALLOWED_REGISTRATION_TRANSITIONS: Record<
  IndigentRegistrationStatusCode,
  readonly IndigentRegistrationStatusCode[]
> = {
  active: ['renewal_due', 'expired', 'suspended', 'deregistered'],
  renewal_due: ['active', 'expired', 'suspended', 'deregistered'],
  expired: ['active', 'suspended', 'deregistered', 'reinstated_on_appeal'],
  suspended: ['active', 'deregistered', 'reinstated_on_appeal'],
  deregistered: ['reinstated_on_appeal'],
  reinstated_on_appeal: ['active', 'renewal_due', 'expired', 'suspended', 'deregistered'],
};

export interface RegistrationTransitionValidationResult {
  valid: boolean;
  errors: string[];
  essentialServicesProtected: true;
  automaticDisconnectionProhibited: true;
}

/**
 * Validates authorised status transitions for an IndigentRegistration (suspension, deregistration,
 * renewal reactivation, or appeal reinstatement), guaranteeing non-disconnection (`AGENTS.md` C4).
 */
export function validateRegistrationStatusTransition(input: {
  currentStatus: IndigentRegistrationStatusCode;
  targetStatus: IndigentRegistrationStatusCode;
  actor: string;
  reason: string;
}): RegistrationTransitionValidationResult {
  const errors: string[] = [];
  if (!input.actor.trim()) {
    errors.push('Authorised officer subject is required.');
  }
  const allowed = ALLOWED_REGISTRATION_TRANSITIONS[input.currentStatus];
  if (!allowed.includes(input.targetStatus)) {
    errors.push(
      `Registration transition from "${input.currentStatus}" to "${input.targetStatus}" is not permitted.`,
    );
  }
  if (input.reason.trim().length < 5) {
    errors.push('A documented reason of at least 5 characters is required for registration status changes.');
  }
  return {
    valid: errors.length === 0,
    errors,
    essentialServicesProtected: true,
    automaticDisconnectionProhibited: true,
  };
}

export interface ReassessmentEvaluationInput {
  triggerType: ReassessmentTriggerTypeCode;
  reassessedMonthlyIncomeZar: string | null;
  policyIncomeThresholdZar: string;
}

export interface ReassessmentEvaluationResult {
  reassessedMonthlyIncomeZar: string | null;
  policyIncomeThresholdZar: string;
  hasMissingIncomeData: boolean;
  exceedsPolicyThreshold: boolean | null;
  recommendedAction:
    | 'retain_registration'
    | 'renew_under_current_policy'
    | 'escalate_for_authorised_review'
    | 'request_additional_information';
  requiresAuthorisedReview: true;
  automaticDisconnectionProhibited: true;
}

/**
 * Exact Decimal.js household reassessment evaluation preserving `NULL != 0` and requiring
 * authorised human verification before any adverse registration change.
 */
export function evaluateReassessment(input: ReassessmentEvaluationInput): ReassessmentEvaluationResult {
  const threshold = new Decimal(input.policyIncomeThresholdZar);
  if (threshold.lte(ZERO)) {
    throw new Error('policyIncomeThresholdZar must be greater than zero.');
  }

  if (input.reassessedMonthlyIncomeZar === null) {
    return {
      reassessedMonthlyIncomeZar: null,
      policyIncomeThresholdZar: threshold.toFixed(2),
      hasMissingIncomeData: true,
      exceedsPolicyThreshold: null,
      recommendedAction: 'request_additional_information',
      requiresAuthorisedReview: true,
      automaticDisconnectionProhibited: true,
    };
  }

  const income = new Decimal(input.reassessedMonthlyIncomeZar);
  if (income.lt(ZERO)) {
    throw new Error('reassessedMonthlyIncomeZar cannot be negative.');
  }

  const exceeds = income.gt(threshold);
  const recommendedAction = exceeds
    ? 'escalate_for_authorised_review'
    : input.triggerType === 'renewal_review' || input.triggerType === 'scheduled_annual'
      ? 'renew_under_current_policy'
      : 'retain_registration';

  return {
    reassessedMonthlyIncomeZar: income.toFixed(2),
    policyIncomeThresholdZar: threshold.toFixed(2),
    hasMissingIncomeData: false,
    exceedsPolicyThreshold: exceeds,
    recommendedAction,
    requiresAuthorisedReview: true,
    automaticDisconnectionProhibited: true,
  };
}

export interface AppealLodgementEvaluation {
  valid: boolean;
  errors: string[];
  appealWindowDeadline: string;
  isWithinWindow: boolean;
}

/**
 * Evaluates appeal lodgement against the pinned policy's `appealWindowDays`. Late appeals are
 * permitted for human consideration only when `lateSubmissionJustification` is documented.
 */
export function validateAppealLodgement(input: {
  decisionDateIso: string;
  lodgedDateIso: string;
  appealWindowDays: number;
  appealGrounds: string;
  lateSubmissionJustification?: string | null;
}): AppealLodgementEvaluation {
  const errors: string[] = [];
  if (!Number.isInteger(input.appealWindowDays) || input.appealWindowDays < 1) {
    throw new Error('appealWindowDays must be a positive integer.');
  }
  if (input.appealGrounds.trim().length < 10) {
    errors.push('Appeal grounds must contain at least 10 characters explaining the basis for review.');
  }
  const decisionDate = parseIsoDateUtc(input.decisionDateIso);
  const lodgedDate = parseIsoDateUtc(input.lodgedDateIso);
  const deadline = addDaysUtc(decisionDate, input.appealWindowDays);
  const isWithinWindow = lodgedDate.getTime() <= deadline.getTime();

  if (
    !isWithinWindow &&
    (!input.lateSubmissionJustification || input.lateSubmissionJustification.trim().length < 10)
  ) {
    errors.push(
      `Appeal lodged after policy window deadline (${formatIsoDateUtc(deadline)}) requires a lateSubmissionJustification of at least 10 characters for human consideration.`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    appealWindowDeadline: formatIsoDateUtc(deadline),
    isWithinWindow,
  };
}

export interface AppealDecisionValidationResult {
  valid: boolean;
  sodViolation: boolean;
  errors: string[];
  decisionSnapshotSha256: string;
}

/**
 * Enforces dual Segregation of Duties on an AppealDecision: the appeals officer must be
 * independent of BOTH the officer who issued the appealed decision AND the officer who lodged the appeal.
 */
export function validateAppealDecisionSod(input: {
  appealRef: string;
  decisionRound: number;
  outcome: AppealDecisionOutcomeCode;
  decisionRationale: string;
  policyVersionSnapshotSha256: string;
  originalDecisionBy: string;
  lodgedBy: string;
  decidedBy: string;
}): AppealDecisionValidationResult {
  const errors: string[] = [];
  let sodViolation = false;

  const origNorm = input.originalDecisionBy.trim().toLowerCase();
  const lodgeNorm = input.lodgedBy.trim().toLowerCase();
  const deciderNorm = input.decidedBy.trim().toLowerCase();

  if (!deciderNorm) {
    errors.push('Independent appeals decision officer subject is required.');
  } else {
    if (deciderNorm === origNorm) {
      sodViolation = true;
      errors.push(
        'Segregation of Duties violation: the officer who made the original adverse decision cannot decide the resulting appeal.',
      );
    }
    if (deciderNorm === lodgeNorm) {
      sodViolation = true;
      errors.push(
        'Segregation of Duties violation: the officer who lodged the appeal cannot decide the appeal outcome.',
      );
    }
  }

  const trimmedRationale = input.decisionRationale.trim();
  if (trimmedRationale.length < 10) {
    errors.push('An appeal decision rationale of at least 10 characters is required.');
  }

  const decisionSnapshotSha256 = sha256Hex({
    appealRef: input.appealRef,
    decisionRound: input.decisionRound,
    outcome: input.outcome,
    decisionRationale: trimmedRationale,
    policyVersionSnapshotSha256: input.policyVersionSnapshotSha256,
    originalDecisionBy: origNorm,
    lodgedBy: lodgeNorm,
    decidedBy: deciderNorm,
  });

  return {
    valid: errors.length === 0,
    sodViolation,
    errors,
    decisionSnapshotSha256,
  };
}

/** Validates Segregation of Duties between submitter/initiator and decider/verifier. */
export function validateActorIndependence(
  makerSubject: string,
  checkerSubject: string,
  contextLabel: string,
): { valid: boolean; error?: string } {
  const m = makerSubject.trim().toLowerCase();
  const c = checkerSubject.trim().toLowerCase();
  if (!m || !c) {
    return { valid: false, error: `${contextLabel}: both maker and checker subjects are required.` };
  }
  if (m === c) {
    return {
      valid: false,
      error: `Segregation of Duties violation (${contextLabel}): "${checkerSubject}" cannot independently verify or decide their own submission.`,
    };
  }
  return { valid: true };
}
