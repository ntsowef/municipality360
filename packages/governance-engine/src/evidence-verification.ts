import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';
import { z } from 'zod';

/** Supported Portfolio of Evidence item categories (Phase 5 §13). */
export const EVIDENCE_CATEGORIES = [
  'document',
  'source_transaction',
  'calculation_record',
  'photograph',
  'financial_report',
  'completion_record',
  'other',
] as const;
export type EvidenceCategoryCode = (typeof EVIDENCE_CATEGORIES)[number];

/** Review status of an individual versioned EvidenceItem. */
export const EVIDENCE_ITEM_STATUSES = ['pending_review', 'adequate', 'inadequate', 'superseded'] as const;
export type EvidenceItemStatusCode = (typeof EVIDENCE_ITEM_STATUSES)[number];

/**
 * Portfolio completeness status explicitly distinguishing missing evidence from
 * evidence that was reviewed and found inadequate (Phase 5 §13).
 */
export const PORTFOLIO_COMPLETENESS_STATUSES = [
  'complete',
  'missing_evidence',
  'inadequate_evidence',
  'pending_review',
] as const;
export type PortfolioCompletenessStatusCode = (typeof PORTFOLIO_COMPLETENESS_STATUSES)[number];

/** Structured lineage target types referenced by EvidenceReference rows. */
export const EVIDENCE_REFERENCE_ENTITY_TYPES = [
  'calculation_execution',
  'canonical_service_request',
  'canonical_work_order',
  'service_resolution',
  'revenue_recovery',
  'financial_exposure',
  'mfa_fact',
  'document',
  'external_record',
] as const;
export type EvidenceReferenceEntityTypeCode = (typeof EVIDENCE_REFERENCE_ENTITY_TYPES)[number];

/**
 * Explicit separation between management approval, internal review, and
 * external verification readiness (Phase 5 §14, AGENTS.md C10).
 * Municipal360 NEVER claims to be an official AGSA or National Treasury verifier.
 */
export const VERIFICATION_TIERS = ['management_review', 'internal_review', 'external_readiness'] as const;
export type VerificationTierCode = (typeof VERIFICATION_TIERS)[number];

/** Outcome status of an EvidenceVerification evaluation. */
export const EVIDENCE_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'verified_with_findings',
  'missing_evidence',
  'inadequate_evidence',
  'reconciliation_exception_raised',
] as const;
export type EvidenceVerificationStatusCode = (typeof EVIDENCE_VERIFICATION_STATUSES)[number];

/**
 * All Phase 5 §14 performance verification & reconciliation discrepancy codes.
 * Every finding is strictly an indicator for authorised review (`indicatorOnly = true`),
 * never an automatic fraud or misconduct classification (AGENTS.md C4).
 */
export const PERFORMANCE_VERIFICATION_FINDING_CODES = [
  'unsupported_reported_result',
  'missing_evidence',
  'inadequate_evidence',
  'duplicate_supporting_record',
  'period_mismatch',
  'methodology_mismatch',
  'unapproved_exclusion',
  'data_quality_issue',
  'reported_vs_calculated_variance',
] as const;
export type PerformanceVerificationFindingCode = (typeof PERFORMANCE_VERIFICATION_FINDING_CODES)[number];

export const VERIFICATION_FINDING_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type VerificationFindingSeverityCode = (typeof VERIFICATION_FINDING_SEVERITIES)[number];

/** Supported immutable historical governance report snapshot categories (Phase 5 §12, §29). */
export const GOVERNANCE_REPORT_SNAPSHOT_TYPES = [
  'sdbip_quarterly',
  'mid_year_assessment',
  'annual_performance_evidence',
  'organisational_scorecard',
  'evidence_verification_pack',
] as const;
export type GovernanceReportSnapshotTypeCode = (typeof GOVERNANCE_REPORT_SNAPSHOT_TYPES)[number];

/** Lifecycle states for an immutable GovernanceReportSnapshot. */
export const REPORT_SNAPSHOT_APPROVAL_STATUSES = ['draft', 'approved', 'superseded'] as const;
export type ReportSnapshotApprovalStatusCode = (typeof REPORT_SNAPSHOT_APPROVAL_STATUSES)[number];

const REF_CODE_RE = /^[A-Za-z0-9._:/-]+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const SIGNED_DECIMAL_4_RE = /^-?\d+(\.\d{1,4})?$/;

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortKeysDeep(record[key]);
    }
    return sorted;
  }
  return value;
}

function sha256Canonical(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(sortKeysDeep(payload)))
    .digest('hex');
}

export const createEvidencePortfolioInputSchema = z.object({
  portfolioRef: z.string().trim().min(3).max(120).regex(REF_CODE_RE),
  indicatorResultId: z.uuid(),
  performanceSubmissionId: z.uuid().nullable().optional(),
  title: z.string().trim().min(3).max(240),
  description: z.string().trim().max(2000).nullable().optional(),
  requiredCategories: z.array(z.enum(EVIDENCE_CATEGORIES)).min(1).max(12),
  minimumItemCount: z.number().int().min(1).max(50).default(1),
  isSynthetic: z.boolean().optional().default(false),
});
export type CreateEvidencePortfolioInput = z.input<typeof createEvidencePortfolioInputSchema>;

export const registerEvidenceItemInputSchema = z.object({
  portfolioId: z.uuid(),
  itemRef: z.string().trim().min(3).max(120).regex(REF_CODE_RE),
  category: z.enum(EVIDENCE_CATEGORIES),
  title: z.string().trim().min(3).max(240),
  description: z.string().trim().max(2000).nullable().optional(),
  documentId: z.uuid().nullable().optional(),
  sourceSystemCode: z.string().trim().min(2).max(80),
  sourceRecordRef: z.string().trim().min(1).max(160),
  reportingPeriodCode: z.string().trim().min(2).max(24),
  checksumSha256: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SHA256_HEX_RE, { error: 'checksumSha256 must be a 64-character lowercase SHA-256 hex digest.' }),
  supersedesItemId: z.uuid().nullable().optional(),
  isSynthetic: z.boolean().optional().default(false),
});
export type RegisterEvidenceItemInput = z.input<typeof registerEvidenceItemInputSchema>;

export const addEvidenceReferenceInputSchema = z.object({
  evidenceItemId: z.uuid(),
  targetEntityType: z.enum(EVIDENCE_REFERENCE_ENTITY_TYPES),
  targetEntityId: z.string().trim().min(1).max(160),
  sourceSystemCode: z.string().trim().min(2).max(80),
  sourceRecordRef: z.string().trim().min(1).max(160),
  reportingPeriodCode: z.string().trim().min(2).max(24),
  notes: z.string().trim().max(1000).nullable().optional(),
  isSynthetic: z.boolean().optional().default(false),
});
export type AddEvidenceReferenceInput = z.input<typeof addEvidenceReferenceInputSchema>;

export const reviewEvidenceItemInputSchema = z.object({
  evidenceItemId: z.uuid(),
  verificationStatus: z.enum(['adequate', 'inadequate']),
  verificationComment: z.string().trim().min(5).max(2000),
});
export type ReviewEvidenceItemInput = z.input<typeof reviewEvidenceItemInputSchema>;

export const reconcilePerformanceEvidenceInputSchema = z.object({
  portfolioId: z.uuid(),
  verificationTier: z.enum(VERIFICATION_TIERS).default('internal_review'),
  reportedValueOverride: z
    .string()
    .trim()
    .regex(SIGNED_DECIMAL_4_RE, { error: 'Must be a valid decimal string (up to 4 decimals).' })
    .nullable()
    .optional(),
  numericTolerance: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,4})?$/)
    .optional()
    .default('0.0001'),
  approvedExclusionRef: z.string().trim().max(160).nullable().optional(),
  reviewerNotes: z.string().trim().min(5).max(2000),
  raiseExceptionIfFindings: z.boolean().optional().default(true),
  isSynthetic: z.boolean().optional().default(false),
});
export type ReconcilePerformanceEvidenceInput = z.input<typeof reconcilePerformanceEvidenceInputSchema>;

export const captureGovernanceReportSnapshotInputSchema = z.object({
  snapshotCode: z.string().trim().min(3).max(100).regex(REF_CODE_RE),
  snapshotType: z.enum(GOVERNANCE_REPORT_SNAPSHOT_TYPES),
  title: z.string().trim().min(3).max(240),
  performancePlanVersionId: z.uuid(),
  reportingPeriodCode: z.string().trim().min(2).max(24),
  financialYearEnd: z.number().int().min(2000).max(2100),
  notes: z.string().trim().max(2000).nullable().optional(),
  isDemonstrationSnapshot: z.boolean().optional().default(true),
  isSynthetic: z.boolean().optional().default(false),
});
export type CaptureGovernanceReportSnapshotInput = z.input<typeof captureGovernanceReportSnapshotInputSchema>;

export const approveGovernanceReportSnapshotInputSchema = z.object({
  snapshotId: z.uuid(),
  approvalNotes: z.string().trim().min(5).max(2000),
});
export type ApproveGovernanceReportSnapshotInput = z.input<typeof approveGovernanceReportSnapshotInputSchema>;

export interface EvidenceCompletenessItemInput {
  id: string;
  itemRef: string;
  category: EvidenceCategoryCode;
  verificationStatus: EvidenceItemStatusCode;
  reportingPeriodCode: string;
}

export interface EvidenceCompletenessEvaluation {
  completenessStatus: PortfolioCompletenessStatusCode;
  activeItemCount: number;
  adequateItemCount: number;
  inadequateItemCount: number;
  pendingReviewItemCount: number;
  missingCategories: EvidenceCategoryCode[];
  inadequateItemRefs: string[];
  summary: string;
}

/**
 * Evaluates Portfolio of Evidence completeness while strictly distinguishing
 * missing evidence from evidence that was reviewed and found inadequate (Phase 5 §13).
 */
export function evaluateEvidenceCompleteness(input: {
  requiredCategories: readonly EvidenceCategoryCode[];
  minimumItemCount: number;
  items: readonly EvidenceCompletenessItemInput[];
}): EvidenceCompletenessEvaluation {
  const activeItems = input.items.filter((item) => item.verificationStatus !== 'superseded');
  const adequateItems = activeItems.filter((item) => item.verificationStatus === 'adequate');
  const inadequateItems = activeItems.filter((item) => item.verificationStatus === 'inadequate');
  const pendingItems = activeItems.filter((item) => item.verificationStatus === 'pending_review');

  const presentCategories = new Set<EvidenceCategoryCode>(activeItems.map((item) => item.category));
  const missingCategories: EvidenceCategoryCode[] = [];
  for (const required of input.requiredCategories) {
    if (!presentCategories.has(required)) {
      missingCategories.push(required);
    }
  }

  const inadequateItemRefs = inadequateItems.map((item) => item.itemRef).sort();

  if (activeItems.length < input.minimumItemCount || missingCategories.length > 0) {
    const reasons: string[] = [];
    if (activeItems.length < input.minimumItemCount) {
      reasons.push(
        `only ${String(activeItems.length)} active item(s) submitted vs minimum ${String(input.minimumItemCount)}`,
      );
    }
    if (missingCategories.length > 0) {
      reasons.push(`missing required category/categories: ${missingCategories.join(', ')}`);
    }
    return {
      completenessStatus: 'missing_evidence',
      activeItemCount: activeItems.length,
      adequateItemCount: adequateItems.length,
      inadequateItemCount: inadequateItems.length,
      pendingReviewItemCount: pendingItems.length,
      missingCategories,
      inadequateItemRefs,
      summary: `Evidence incomplete (missing evidence): ${reasons.join('; ')}.`,
    };
  }

  if (inadequateItems.length > 0) {
    return {
      completenessStatus: 'inadequate_evidence',
      activeItemCount: activeItems.length,
      adequateItemCount: adequateItems.length,
      inadequateItemCount: inadequateItems.length,
      pendingReviewItemCount: pendingItems.length,
      missingCategories: [],
      inadequateItemRefs,
      summary: `Evidence reviewed and found inadequate on ${String(inadequateItems.length)} item(s): ${inadequateItemRefs.join(', ')}.`,
    };
  }

  if (pendingItems.length > 0) {
    return {
      completenessStatus: 'pending_review',
      activeItemCount: activeItems.length,
      adequateItemCount: adequateItems.length,
      inadequateItemCount: 0,
      pendingReviewItemCount: pendingItems.length,
      missingCategories: [],
      inadequateItemRefs: [],
      summary: `${String(pendingItems.length)} submitted evidence item(s) awaiting independent adequacy review.`,
    };
  }

  return {
    completenessStatus: 'complete',
    activeItemCount: activeItems.length,
    adequateItemCount: adequateItems.length,
    inadequateItemCount: 0,
    pendingReviewItemCount: 0,
    missingCategories: [],
    inadequateItemRefs: [],
    summary: `Portfolio complete: ${String(adequateItems.length)} active item(s) verified adequate across all required categories.`,
  };
}

export interface EvidenceReferenceSnapshot {
  evidenceItemRef: string;
  targetEntityType: EvidenceReferenceEntityTypeCode;
  targetEntityId: string;
  sourceSystemCode: string;
  sourceRecordRef: string;
  reportingPeriodCode: string;
}

export interface PerformanceVerificationFinding {
  code: PerformanceVerificationFindingCode;
  severity: VerificationFindingSeverityCode;
  indicatorOnly: true;
  title: string;
  detail: string;
  affectedRefs: string[];
}

export interface PerformanceReconciliationInput {
  indicatorCode: string;
  reportingPeriodCode: string;
  targetDirection: 'higher_is_better' | 'lower_is_better' | 'threshold_range' | 'milestone';
  reportedValue: string | null;
  calculatedValue: string | null;
  reportedOutcome: string;
  calculatedOutcome: string | null;
  numericTolerance: string;
  requiredCategories: readonly EvidenceCategoryCode[];
  minimumItemCount: number;
  items: readonly EvidenceCompletenessItemInput[];
  references: readonly EvidenceReferenceSnapshot[];
  expectedMethodologySha256: string | null;
  executionMethodologySha256: string | null;
  exclusionCount: number;
  approvedExclusionRef: string | null;
  dataQualityWarnings: readonly string[];
  verificationTier: VerificationTierCode;
}

export interface PerformanceReconciliationOutput {
  completeness: EvidenceCompletenessEvaluation;
  verificationStatus: EvidenceVerificationStatusCode;
  reportedValue: string | null;
  calculatedValue: string | null;
  varianceValue: string | null;
  findings: PerformanceVerificationFinding[];
  shouldRaiseReviewException: boolean;
  highestSeverity: VerificationFindingSeverityCode | null;
  verificationTier: VerificationTierCode;
  nonEndorsementDisclaimer: string;
}

const SEVERITY_RANK: Record<VerificationFindingSeverityCode, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export const GOVERNANCE_VERIFICATION_DISCLAIMER =
  'Municipal360 verification findings are indicators for authorised municipal review only (AGENTS.md C4) and do not constitute official Auditor-General, National Treasury, or fraud determinations (AGENTS.md C10).';

/**
 * Deterministically reconciles reported performance against calculated performance,
 * Portfolio of Evidence completeness, supporting lineage references, active methodology
 * hashes, exclusion authorisations, and data-quality warnings (Phase 5 §14).
 */
export function reconcilePerformanceEvidence(
  input: PerformanceReconciliationInput,
): PerformanceReconciliationOutput {
  const completeness = evaluateEvidenceCompleteness({
    requiredCategories: input.requiredCategories,
    minimumItemCount: input.minimumItemCount,
    items: input.items,
  });

  const findings: PerformanceVerificationFinding[] = [];
  const activeItems = input.items.filter((item) => item.verificationStatus !== 'superseded');

  // 1 & 2. Missing vs Inadequate evidence (strictly distinct per Phase 5 §13)
  if (completeness.completenessStatus === 'missing_evidence') {
    findings.push({
      code: 'missing_evidence',
      severity: 'high',
      indicatorOnly: true,
      title: 'Missing required supporting evidence',
      detail: completeness.summary,
      affectedRefs: completeness.missingCategories,
    });
  } else if (completeness.completenessStatus === 'inadequate_evidence') {
    findings.push({
      code: 'inadequate_evidence',
      severity: 'high',
      indicatorOnly: true,
      title: 'Submitted supporting evidence reviewed as inadequate',
      detail: completeness.summary,
      affectedRefs: completeness.inadequateItemRefs,
    });
  }

  // 3. Reported vs Calculated numeric variance (exact decimal.js)
  let varianceValue: string | null = null;
  let exceedsEvidenceSupported = false;

  if (input.reportedValue !== null && input.calculatedValue !== null) {
    const reported = new Decimal(input.reportedValue);
    const calculated = new Decimal(input.calculatedValue);
    const diff = reported.minus(calculated);
    const absDiff = diff.abs();
    const tolerance = new Decimal(input.numericTolerance);
    varianceValue = diff.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);

    if (absDiff.gt(tolerance)) {
      findings.push({
        code: 'reported_vs_calculated_variance',
        severity: 'high',
        indicatorOnly: true,
        title: 'Variance between reported and calculated performance',
        detail: `Indicator ${input.indicatorCode} (${input.reportingPeriodCode}) reported ${reported.toFixed(4)} vs calculated ${calculated.toFixed(4)} (variance ${varianceValue}, tolerance ${tolerance.toFixed(4)}). Flagged for authorised review.`,
        affectedRefs: [input.indicatorCode, input.reportingPeriodCode],
      });

      if (
        (input.targetDirection === 'higher_is_better' && reported.gt(calculated)) ||
        (input.targetDirection === 'lower_is_better' && reported.lt(calculated)) ||
        (input.targetDirection === 'threshold_range' &&
          input.reportedOutcome === 'achieved' &&
          input.calculatedOutcome !== 'achieved')
      ) {
        exceedsEvidenceSupported = true;
      }
    }
  }

  // 4. Unsupported reported result (Phase 5 §14 & §32 #3: claimed achieved without adequate evidence OR reported better than calculated)
  const claimedAchievedWithoutAdequateEvidence =
    input.reportedOutcome === 'achieved' &&
    (completeness.completenessStatus === 'missing_evidence' ||
      completeness.completenessStatus === 'inadequate_evidence');

  if (exceedsEvidenceSupported || claimedAchievedWithoutAdequateEvidence) {
    const reasons: string[] = [];
    if (exceedsEvidenceSupported) {
      reasons.push(
        `reported performance (${input.reportedValue ?? 'null'}) exceeds calculated/evidence-supported performance (${input.calculatedValue ?? 'null'})`,
      );
    }
    if (claimedAchievedWithoutAdequateEvidence) {
      reasons.push(
        `reported outcome 'achieved' lacks complete adequate evidence (${completeness.completenessStatus})`,
      );
    }
    findings.push({
      code: 'unsupported_reported_result',
      severity: 'high',
      indicatorOnly: true,
      title: 'Reported performance not fully supported by verified evidence',
      detail: `${reasons.join('; ')}. Indicator requires authorised municipal verification review (never auto-classified as misconduct).`,
      affectedRefs: [input.indicatorCode, input.reportingPeriodCode],
    });
  }

  // 5. Duplicate supporting record references across the portfolio
  const refCounts = new Map<string, string[]>();
  for (const ref of input.references) {
    const key = `${ref.sourceSystemCode.trim().toUpperCase()}::${ref.sourceRecordRef.trim().toUpperCase()}`;
    const existing = refCounts.get(key) ?? [];
    existing.push(ref.evidenceItemRef);
    refCounts.set(key, existing);
  }
  const duplicateKeys: string[] = [];
  for (const [key, itemRefs] of refCounts.entries()) {
    if (itemRefs.length > 1) {
      duplicateKeys.push(`${key} (x${String(itemRefs.length)})`);
    }
  }
  if (duplicateKeys.length > 0) {
    findings.push({
      code: 'duplicate_supporting_record',
      severity: 'medium',
      indicatorOnly: true,
      title: 'Duplicate supporting source record citations detected',
      detail: `Supporting records cited multiple times within portfolio: ${duplicateKeys.sort().join(', ')}.`,
      affectedRefs: duplicateKeys.sort(),
    });
  }

  // 6. Reporting period mismatch on active evidence items or lineage references
  const periodMismatchRefs = new Set<string>();
  const expectedPeriod = input.reportingPeriodCode.trim().toUpperCase();
  for (const item of activeItems) {
    if (item.reportingPeriodCode.trim().toUpperCase() !== expectedPeriod) {
      periodMismatchRefs.add(`${item.itemRef} (${item.reportingPeriodCode})`);
    }
  }
  for (const ref of input.references) {
    if (ref.reportingPeriodCode.trim().toUpperCase() !== expectedPeriod) {
      periodMismatchRefs.add(`${ref.sourceRecordRef} (${ref.reportingPeriodCode})`);
    }
  }
  if (periodMismatchRefs.size > 0) {
    const sorted = [...periodMismatchRefs].sort();
    findings.push({
      code: 'period_mismatch',
      severity: 'medium',
      indicatorOnly: true,
      title: 'Evidence reporting period does not match indicator period',
      detail: `Expected reporting period ${input.reportingPeriodCode}; mismatched evidence refs: ${sorted.join(', ')}.`,
      affectedRefs: sorted,
    });
  }

  // 7. Calculation methodology mismatch
  if (
    input.expectedMethodologySha256 !== null &&
    input.executionMethodologySha256 !== null &&
    input.expectedMethodologySha256 !== input.executionMethodologySha256
  ) {
    findings.push({
      code: 'methodology_mismatch',
      severity: 'high',
      indicatorOnly: true,
      title: 'Calculation execution methodology differs from active indicator methodology',
      detail: `Execution methodology SHA-256 (${input.executionMethodologySha256.slice(0, 12)}…) differs from active methodology (${input.expectedMethodologySha256.slice(0, 12)}…).`,
      affectedRefs: [input.indicatorCode],
    });
  }

  // 8. Unapproved exclusions
  if (
    input.exclusionCount > 0 &&
    (input.approvedExclusionRef === null || input.approvedExclusionRef.trim().length === 0)
  ) {
    findings.push({
      code: 'unapproved_exclusion',
      severity: 'medium',
      indicatorOnly: true,
      title: 'Population exclusions recorded without approved exclusion authorisation',
      detail: `${String(input.exclusionCount)} exclusion(s) were applied without a recorded approved exclusion reference.`,
      affectedRefs: [input.indicatorCode, input.reportingPeriodCode],
    });
  }

  // 9. Underlying data-quality warnings
  if (input.dataQualityWarnings.length > 0) {
    findings.push({
      code: 'data_quality_issue',
      severity: 'medium',
      indicatorOnly: true,
      title: 'Underlying data-quality warnings present on calculation',
      detail: `${String(input.dataQualityWarnings.length)} data-quality warning(s): ${input.dataQualityWarnings.join(' | ')}.`,
      affectedRefs: [input.indicatorCode],
    });
  }

  let highestSeverity: VerificationFindingSeverityCode | null = null;
  for (const f of findings) {
    if (highestSeverity === null || SEVERITY_RANK[f.severity] > SEVERITY_RANK[highestSeverity]) {
      highestSeverity = f.severity;
    }
  }

  let verificationStatus: EvidenceVerificationStatusCode;
  if (findings.length === 0) {
    verificationStatus = completeness.completenessStatus === 'complete' ? 'verified' : 'pending';
  } else if (completeness.completenessStatus === 'missing_evidence' && findings.length === 1) {
    verificationStatus = 'missing_evidence';
  } else if (completeness.completenessStatus === 'inadequate_evidence' && findings.length === 1) {
    verificationStatus = 'inadequate_evidence';
  } else {
    verificationStatus = 'verified_with_findings';
  }

  return {
    completeness,
    verificationStatus,
    reportedValue: input.reportedValue,
    calculatedValue: input.calculatedValue,
    varianceValue,
    findings,
    shouldRaiseReviewException: findings.length > 0,
    highestSeverity,
    verificationTier: input.verificationTier,
    nonEndorsementDisclaimer: GOVERNANCE_VERIFICATION_DISCLAIMER,
  };
}

/** Deterministic SHA-256 fingerprint for deduplicating Governance verification exceptions in Phase 3 `tenant.exception`. */
export function computeVerificationExceptionFingerprint(input: {
  municipalityId: string;
  indicatorResultId: string;
  reportingPeriodCode: string;
  findingCodes: readonly PerformanceVerificationFindingCode[];
}): string {
  return sha256Canonical({
    kind: 'm360.governance.verification_exception.v1',
    municipalityId: input.municipalityId,
    indicatorResultId: input.indicatorResultId,
    reportingPeriodCode: input.reportingPeriodCode.trim().toUpperCase(),
    findingCodes: [...new Set(input.findingCodes)].sort(),
  });
}

/** Deterministic canonical SHA-256 digest for an EvidenceReference lineage row. */
export function computeEvidenceReferenceSha256(input: {
  evidenceItemId: string;
  targetEntityType: EvidenceReferenceEntityTypeCode;
  targetEntityId: string;
  sourceSystemCode: string;
  sourceRecordRef: string;
  reportingPeriodCode: string;
}): string {
  return sha256Canonical({
    kind: 'm360.governance.evidence_reference.v1',
    ...input,
  });
}

/** Deterministic canonical SHA-256 digest for an EvidenceVerification evaluation record. */
export function computeEvidenceVerificationSha256(input: {
  portfolioId: string;
  indicatorResultId: string;
  verificationTier: VerificationTierCode;
  verificationStatus: EvidenceVerificationStatusCode;
  completenessStatus: PortfolioCompletenessStatusCode;
  reportedValue: string | null;
  calculatedValue: string | null;
  varianceValue: string | null;
  findingCodes: readonly PerformanceVerificationFindingCode[];
  verifiedBy: string;
}): string {
  return sha256Canonical({
    kind: 'm360.governance.evidence_verification.v1',
    ...input,
    findingCodes: [...input.findingCodes].sort(),
  });
}

/** Deterministic canonical SHA-256 digest for an immutable GovernanceReportSnapshot payload. */
export function computeReportSnapshotSha256(input: {
  snapshotCode: string;
  snapshotType: GovernanceReportSnapshotTypeCode;
  performancePlanVersionId: string;
  reportingPeriodCode: string;
  financialYearEnd: number;
  versionNumber: number;
  payload: unknown;
  sourceReferences: unknown;
}): string {
  return sha256Canonical({
    kind: 'm360.governance.report_snapshot.v1',
    ...input,
  });
}

/** Validates maker-checker Segregation of Duties (case-insensitive trimmed equality rejected). */
export function assertDistinctGovernanceActors(
  actorA: string | null | undefined,
  actorB: string | null | undefined,
  contextLabel: string,
): void {
  if (!actorA || !actorB) {
    return;
  }
  if (actorA.trim().toLowerCase() === actorB.trim().toLowerCase()) {
    throw new Error(
      `Segregation of duties violation (${contextLabel}): actor '${actorB}' cannot approve or verify their own submission/artifact.`,
    );
  }
}
