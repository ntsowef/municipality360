import { createHash } from 'node:crypto';

import { Decimal } from 'decimal.js';
import { z } from 'zod';

import { haversineDistanceMeters, resolveServiceCategory } from './intelligence.js';
import type { ServiceCategoryRecord, ServiceDomainCode, ServiceRequestIntelligenceInput } from './types.js';
import type { ServiceWorkOrderInput } from './work-order-reconciliation.js';

export const RESOLUTION_VERIFICATION_STATUSES = [
  'pending_verification',
  'verified',
  'rejected_insufficient_evidence',
  'reopened_after_verification',
] as const;
export type ResolutionVerificationStatusCode = (typeof RESOLUTION_VERIFICATION_STATUSES)[number];

export const COMPLETION_EVIDENCE_TYPES = [
  'photo_before',
  'photo_after',
  'geo_checkin',
  'supervisor_signoff',
  'citizen_confirmation',
  'lab_or_test_cert',
  'contractor_job_card',
  'other',
] as const;
export type CompletionEvidenceTypeCode = (typeof COMPLETION_EVIDENCE_TYPES)[number];

export const EVIDENCE_REVIEW_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type EvidenceReviewStatusCode = (typeof EVIDENCE_REVIEW_STATUSES)[number];

export const REPEAT_FAILURE_STATUSES = [
  'open',
  'under_review',
  'capital_intervention_recommended',
  'resolved',
  'dismissed',
] as const;
export type RepeatFailureStatusCode = (typeof REPEAT_FAILURE_STATUSES)[number];

export const PERFORMANCE_SCOPE_TYPES = [
  'municipality',
  'region',
  'ward',
  'department',
  'contractor',
  'service_category',
] as const;
export type PerformanceScopeTypeCode = (typeof PERFORMANCE_SCOPE_TYPES)[number];

export const CITIZEN_FEEDBACK_CHANNELS = [
  'ussd',
  'web_portal',
  'call_centre',
  'walk_in',
  'mobile_app',
  'sms_survey',
] as const;
export type CitizenFeedbackChannelCode = (typeof CITIZEN_FEEDBACK_CHANNELS)[number];

export const SMALL_COUNT_SUPPRESSION_THRESHOLD = 5;

export interface ServiceIndicatorMethodologyEntry {
  code: string;
  name: string;
  formula: string;
  numerator: string;
  denominator: string;
  exclusionsAndNullRule: string;
  c9Notice: string;
}

export const SERVICE_CONTROL_TOWER_METHODOLOGY: readonly ServiceIndicatorMethodologyEntry[] = [
  {
    code: 'SVC-IND-01',
    name: 'Resolution Verification Rate (%)',
    formula: '(verifiedResolvedCount / reportedResolvedCount) * 100',
    numerator: 'Resolutions verified by an independent SoD verifier with accepted evidence where required',
    denominator: 'All reported ServiceResolution rows in scope (excl. cancelled)',
    exclusionsAndNullRule: 'Returns null when reportedResolvedCount = 0 (never coerced to 0%).',
    c9Notice: 'Distinguishes CRM/FSM reported completion from independently verified physical completion.',
  },
  {
    code: 'SVC-IND-02',
    name: 'Service SLA Compliance Rate (%)',
    formula: '(slaMetCount / slaEvaluatedCount) * 100',
    numerator: 'Phase 3 service_delivery SLAClock rows with status = met',
    denominator: 'Evaluated service_delivery SLAClock rows (status IN met, breached)',
    exclusionsAndNullRule:
      'Excludes active/paused clocks still inside window; returns null when denominator = 0.',
    c9Notice:
      'Tagged isDemonstrationStandards = true unless backed by a cited councilResolutionRef (AGENTS.md C9).',
  },
  {
    code: 'SVC-IND-03',
    name: 'Mean Time to Resolution (Minutes)',
    formula: 'SUM(resolvedAt - reportedAt) / COUNT(resolvedRequests)',
    numerator: 'Sum of whole resolution minutes where resolvedAt >= reportedAt',
    denominator: 'Count of resolved requests with valid timestamps',
    exclusionsAndNullRule:
      'Excludes open/cancelled requests and negative durations; returns null when count = 0.',
    c9Notice: 'Derived from authoritative CRM/FSM timestamps ingested read-only via M360 Connect.',
  },
  {
    code: 'SVC-IND-04',
    name: 'Incident Reopen Rate (%)',
    formula: '(reopenedCount / (resolvedCount + reopenedCount)) * 100',
    numerator: 'Reopened requests or resolutions reopened after verification',
    denominator: 'Resolved + reopened requests in scope',
    exclusionsAndNullRule: 'Excludes newly logged open incidents; returns null when denominator = 0.',
    c9Notice:
      'Indicator for quality review only; never auto-penalises contractors or alters CRM records (C4).',
  },
  {
    code: 'SVC-IND-05',
    name: 'Completion Evidence Compliance Rate (%)',
    formula: '(resolutionsWithAcceptedEvidence / evidenceRequiredResolutions) * 100',
    numerator: 'Evidence-required resolutions with >= 1 accepted CompletionEvidence record',
    denominator: 'Resolutions on categories where requiresCompletionEvidence = true',
    exclusionsAndNullRule:
      'Excludes categories not requiring completion evidence; returns null when denominator = 0.',
    c9Notice: 'Auditability indicator supporting municipal verification workflows.',
  },
  {
    code: 'SVC-IND-06',
    name: 'Repeat Infrastructure Failure Clusters',
    formula: 'COUNT(RepeatFailure WHERE status IN (open, under_review, capital_intervention_recommended))',
    numerator: 'Distinct recurring asset/spatial failure clusters (>= 2 non-duplicate incidents)',
    denominator: 'Scope total (ward, region, category, or municipality)',
    exclusionsAndNullRule:
      'Strictly excludes open spatial/temporal duplicate clusters during a single outage.',
    c9Notice: 'Read-only asset reliability indicator for review and capital planning input (C4).',
  },
  {
    code: 'SVC-IND-07',
    name: 'Citizen Satisfaction Mean Rating (1-5)',
    formula: 'SUM(rating) / COUNT(CitizenFeedback)',
    numerator: 'Sum of integer ratings (1..5) from zero-PII CitizenFeedback',
    denominator: 'Count of feedback submissions in scope',
    exclusionsAndNullRule:
      'Returns null when citizenFeedbackCount = 0; stores zero personal identifiers (C8).',
    c9Notice: 'Complementary citizen feedback signal; not a statutory survey.',
  },
  {
    code: 'SVC-IND-08',
    name: 'Citizen Resolution Confirmation Rate (%)',
    formula: '(confirmedCount / answeredConfirmationCount) * 100',
    numerator: 'CitizenFeedback rows where resolutionConfirmedByCitizen = true',
    denominator: 'CitizenFeedback rows where resolutionConfirmedByCitizen IS NOT NULL',
    exclusionsAndNullRule: 'Excludes unanswered confirmation items; returns null when denominator = 0.',
    c9Notice: 'Supports independent review of reported CRM closures.',
  },
];

// =============================================================================
// Zod Schemas
// =============================================================================

export const recordServiceResolutionInputSchema = z.object({
  serviceRequestId: z.uuid(),
  workOrderId: z.uuid().nullable().optional(),
  reportedResolutionAt: z.iso.datetime({ offset: true }),
  reportedBy: z.string().trim().min(2).max(255),
  reportedSummary: z.string().trim().min(3).max(2000),
  contractorRef: z.string().trim().min(2).max(80).nullable().optional(),
  contractorName: z.string().trim().min(2).max(200).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});

export const attachCompletionEvidenceInputSchema = z.object({
  serviceResolutionId: z.uuid(),
  workOrderId: z.uuid().nullable().optional(),
  documentId: z.uuid().nullable().optional(),
  evidenceType: z.enum(COMPLETION_EVIDENCE_TYPES),
  title: z.string().trim().min(2).max(240),
  description: z.string().trim().max(2000).nullable().optional(),
  externalReference: z.string().trim().max(200).nullable().optional(),
  evidenceSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, 'evidenceSha256 must be a 64-character hex digest')
    .nullable()
    .optional(),
  capturedAt: z.iso.datetime({ offset: true }),
  capturedBy: z.string().trim().min(2).max(255),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});

export const recordCitizenFeedbackInputSchema = z.object({
  feedbackRef: z.string().trim().min(2).max(100),
  serviceRequestId: z.uuid(),
  serviceResolutionId: z.uuid().nullable().optional(),
  channel: z.enum(CITIZEN_FEEDBACK_CHANNELS),
  rating: z.number().int().min(1).max(5),
  resolutionConfirmedByCitizen: z.boolean().nullable().optional(),
  commentRedacted: z.string().trim().max(1500).nullable().optional(),
  ward: z.string().trim().max(80).nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  submittedAt: z.iso.datetime({ offset: true }),
  isSynthetic: z.boolean().default(false),
});

// =============================================================================
// Segregation of Duties & Resolution Verification Guardrails
// =============================================================================

export interface ValidateResolutionVerificationInput {
  currentStatus: ResolutionVerificationStatusCode;
  targetStatus: Extract<
    ResolutionVerificationStatusCode,
    'verified' | 'rejected_insufficient_evidence' | 'reopened_after_verification'
  >;
  reportedBy: string;
  verifierSubject: string;
  requiresCompletionEvidence: boolean;
  acceptedEvidenceCount: number;
  verificationNote: string;
}

export interface ResolutionVerificationCheckResult {
  ok: boolean;
  reasonCode?: 'SOD_VIOLATION' | 'MISSING_REQUIRED_EVIDENCE' | 'INVALID_TRANSITION' | 'NOTE_REQUIRED';
  message: string;
}

/**
 * Enforces independent verification Segregation of Duties (`verifierSubject !== reportedBy`)
 * and mandatory accepted completion evidence when `requiresCompletionEvidence === true` (Phase 4 §7).
 */
export function validateResolutionVerification(
  input: ValidateResolutionVerificationInput,
): ResolutionVerificationCheckResult {
  if (input.verificationNote.trim().length < 3) {
    return {
      ok: false,
      reasonCode: 'NOTE_REQUIRED',
      message: 'An audited verification note (at least 3 characters) is required.',
    };
  }

  if (input.verifierSubject.trim().toLowerCase() === input.reportedBy.trim().toLowerCase()) {
    return {
      ok: false,
      reasonCode: 'SOD_VIOLATION',
      message:
        'Segregation of Duties violation: the actor who reported completion cannot independently verify the same resolution.',
    };
  }

  if (input.targetStatus === 'reopened_after_verification' && input.currentStatus !== 'verified') {
    return {
      ok: false,
      reasonCode: 'INVALID_TRANSITION',
      message: `Cannot mark resolution reopened_after_verification from status '${input.currentStatus}'; it must first be 'verified'.`,
    };
  }

  if (
    input.targetStatus === 'verified' &&
    input.requiresCompletionEvidence &&
    input.acceptedEvidenceCount < 1
  ) {
    return {
      ok: false,
      reasonCode: 'MISSING_REQUIRED_EVIDENCE',
      message:
        'Independent verification requires at least one accepted CompletionEvidence item for this service category.',
    };
  }

  return {
    ok: true,
    message: `Verification decision '${input.targetStatus}' authorised for independent verifier.`,
  };
}

// =============================================================================
// Deterministic Repeat Infrastructure Failure Detection
// =============================================================================

export interface DetectedRepeatFailureCluster {
  clusterKey: string;
  serviceCategoryId: string | null;
  serviceCategoryCode: string;
  serviceDomain: ServiceDomainCode;
  geoAreaId: string | null;
  assetReferenceId: string | null;
  ward: string | null;
  region: string | null;
  occurrenceCount: number;
  firstReportedAt: string;
  lastReportedAt: string;
  centroidLat: number | null;
  centroidLng: number | null;
  radiusMeters: number;
  relatedRequestRefs: string[];
  relatedWorkOrderRefs: string[];
  severity: 'medium' | 'high' | 'critical';
  summary: string;
  indicatorOnly: true;
  isSynthetic: boolean;
}

const CLOSED_STATUSES = new Set(['resolved', 'closed']);

/**
 * Deterministically detects recurring infrastructure failure clusters across canonical requests,
 * strictly separating genuine repeat failures (shared asset OR recurring spatial incidents after a
 * prior resolution or outside `duplicateWindowHours`) from open spatial/temporal duplicate tickets.
 */
export function detectRepeatFailures(input: {
  requests: readonly ServiceRequestIntelligenceInput[];
  workOrders?: readonly ServiceWorkOrderInput[];
  categories: readonly ServiceCategoryRecord[];
}): DetectedRepeatFailureCluster[] {
  const workOrdersBySrId = new Map<string, string[]>();
  for (const wo of input.workOrders ?? []) {
    if (!wo.serviceRequestId) continue;
    const list = workOrdersBySrId.get(wo.serviceRequestId) ?? [];
    list.push(wo.externalWorkOrderRef);
    workOrdersBySrId.set(wo.serviceRequestId, list);
  }

  type EnrichedReq = {
    req: ServiceRequestIntelligenceInput;
    category: ServiceCategoryRecord | null;
    catCode: string;
    domain: ServiceDomainCode;
    reportedMs: number;
    dupRadius: number;
    dupWindowMs: number;
  };

  const enriched: EnrichedReq[] = input.requests
    .filter((r) => r.normalisedStatus !== 'cancelled')
    .map((req) => {
      const category = resolveServiceCategory(
        { serviceCategory: req.serviceCategory, serviceSubcategory: req.serviceSubcategory },
        input.categories,
      );
      return {
        req,
        category,
        catCode: (category?.code ?? req.serviceCategory).trim().toUpperCase(),
        domain: category?.domain ?? 'other',
        reportedMs: Date.parse(req.reportedAt),
        dupRadius: category?.duplicateRadiusMeters ?? 50,
        dupWindowMs: (category?.duplicateWindowHours ?? 24) * 3_600_000,
      };
    })
    .sort(
      (a, b) => a.reportedMs - b.reportedMs || a.req.externalReference.localeCompare(b.req.externalReference),
    );

  const visited = new Set<string>();
  const clusters: DetectedRepeatFailureCluster[] = [];

  for (let i = 0; i < enriched.length; i += 1) {
    const seed = enriched[i];
    if (!seed || visited.has(seed.req.id)) continue;

    const repeatRadius = Math.max(seed.dupRadius * 2, 120);
    const group: EnrichedReq[] = [seed];

    for (let j = i + 1; j < enriched.length; j += 1) {
      const peer = enriched[j];
      if (!peer || visited.has(peer.req.id)) continue;
      if (peer.catCode !== seed.catCode) continue;

      const sameAsset =
        seed.req.assetReferenceId !== null &&
        peer.req.assetReferenceId !== null &&
        seed.req.assetReferenceId === peer.req.assetReferenceId;

      const spatiallyClose =
        seed.req.latitude !== null &&
        seed.req.longitude !== null &&
        peer.req.latitude !== null &&
        peer.req.longitude !== null &&
        haversineDistanceMeters(
          seed.req.latitude,
          seed.req.longitude,
          peer.req.latitude,
          peer.req.longitude,
        ) <= repeatRadius;

      if (sameAsset || spatiallyClose) {
        group.push(peer);
      }
    }

    if (group.length < 2) continue;

    // Must represent genuinely distinct recurring operational events — NOT a single open duplicate burst!
    const first = group[0];
    const last = group[group.length - 1];
    if (!first || !last) continue;
    const spanMs = last.reportedMs - first.reportedMs;
    const hasPriorClosed = group.slice(0, -1).some((g) => CLOSED_STATUSES.has(g.req.normalisedStatus));
    const hasReopened = group.some((g) => g.req.normalisedStatus === 'reopened');
    const isGenuineRepeat = hasPriorClosed || hasReopened || spanMs > seed.dupWindowMs;

    if (!isGenuineRepeat) continue;

    for (const g of group) visited.add(g.req.id);

    const coords = group.filter((g) => g.req.latitude !== null && g.req.longitude !== null);
    const centroidLat =
      coords.length > 0
        ? Number((coords.reduce((s, g) => s + (g.req.latitude ?? 0), 0) / coords.length).toFixed(6))
        : null;
    const centroidLng =
      coords.length > 0
        ? Number((coords.reduce((s, g) => s + (g.req.longitude ?? 0), 0) / coords.length).toFixed(6))
        : null;

    const relatedRequestRefs = group.map((g) => g.req.externalReference).sort();
    const relatedWoSet = new Set<string>();
    for (const g of group) {
      for (const woRef of workOrdersBySrId.get(g.req.id) ?? []) {
        relatedWoSet.add(woRef);
      }
    }
    const relatedWorkOrderRefs = [...relatedWoSet].sort();

    const assetId = group.find((g) => g.req.assetReferenceId)?.req.assetReferenceId ?? null;
    const ward = group.find((g) => g.req.ward)?.req.ward ?? null;
    const region = group.find((g) => g.req.region)?.req.region ?? null;
    const geoAreaId = group.find((g) => g.req.geoAreaId)?.req.geoAreaId ?? null;

    const anchorSeed = assetId
      ? `asset:${assetId}`
      : centroidLat !== null && centroidLng !== null
        ? `geo:${centroidLat.toFixed(3)},${centroidLng.toFixed(3)}`
        : `ward:${(ward ?? 'unknown').toLowerCase()}`;
    const hash12 = createHash('sha256').update(`${seed.catCode}|${anchorSeed}`).digest('hex').slice(0, 12);
    const clusterKey = `rf:${seed.domain}:${seed.catCode.toLowerCase()}:${hash12}`;

    const hasCritical = group.some((g) => g.req.priority === 'critical');
    const severity: 'medium' | 'high' | 'critical' =
      group.length >= 4 || hasCritical ? 'critical' : group.length >= 3 ? 'high' : 'medium';

    clusters.push({
      clusterKey,
      serviceCategoryId: seed.category?.id ?? null,
      serviceCategoryCode: seed.catCode,
      serviceDomain: seed.domain,
      geoAreaId,
      assetReferenceId: assetId,
      ward,
      region,
      occurrenceCount: group.length,
      firstReportedAt: first.req.reportedAt,
      lastReportedAt: last.req.reportedAt,
      centroidLat,
      centroidLng,
      radiusMeters: repeatRadius,
      relatedRequestRefs,
      relatedWorkOrderRefs,
      severity,
      summary: `${group.length} recurring ${seed.catCode} incidents detected in ${ward ?? 'municipality'} across ${Math.max(1, Math.round(spanMs / 86_400_000))} day(s) (${relatedRequestRefs.join(', ')}) — indicator for engineering root-cause review.`,
      indicatorOnly: true,
      isSynthetic: group.some((g) => g.req.isSynthetic),
    });
  }

  return clusters.sort(
    (a, b) => b.occurrenceCount - a.occurrenceCount || a.clusterKey.localeCompare(b.clusterKey),
  );
}

// =============================================================================
// Exact Decimal Service Performance Rollups (6 Dimensions, NULL-Preserving)
// =============================================================================

export interface ServiceResolutionPerfInput {
  id: string;
  serviceRequestId: string;
  verificationStatus: ResolutionVerificationStatusCode;
  contractorRef: string | null;
  contractorName: string | null;
  acceptedEvidenceCount: number;
  requiresCompletionEvidence: boolean;
  isSynthetic: boolean;
}

export interface ServiceSlaPerfInput {
  entityId: string;
  status: 'running' | 'paused' | 'approaching' | 'breached' | 'met';
  isDemonstrationTarget: boolean;
}

export interface CitizenFeedbackPerfInput {
  serviceRequestId: string;
  rating: number;
  resolutionConfirmedByCitizen: boolean | null;
  isSynthetic: boolean;
}

export interface ComputedServicePerformanceRow {
  periodCode: string;
  scopeType: PerformanceScopeTypeCode;
  scopeKey: string;
  scopeLabel: string;
  orgUnitId: string | null;
  geoAreaId: string | null;
  serviceCategoryId: string | null;
  contractorRef: string | null;
  totalRequests: number;
  openBacklogCount: number;
  resolvedCount: number;
  reportedResolvedCount: number;
  verifiedResolvedCount: number;
  verificationRatePct: string | null;
  slaEvaluatedCount: number;
  slaMetCount: number;
  slaCompliancePct: string | null;
  avgResolutionMinutes: string | null;
  reopenedCount: number;
  reopenRatePct: string | null;
  repeatFailureCount: number;
  missingEvidenceCount: number;
  avgCitizenRating: string | null;
  citizenFeedbackCount: number;
  citizenConfirmationRatePct: string | null;
  isDemonstrationStandards: boolean;
  isSynthetic: boolean;
}

function pctOrNull(numerator: number, denominator: number): string | null {
  if (denominator <= 0) return null;
  return new Decimal(numerator)
    .div(denominator)
    .mul(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

function avgOrNull(sum: Decimal, count: number): string | null {
  if (count <= 0) return null;
  return sum.div(count).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'unassigned'
  );
}

/**
 * Computes exact `decimal.js` KPI rollups across municipality, region, ward, department,
 * contractor, and service category dimensions. Strictly returns `null` when any denominator is 0.
 */
export function computeServicePerformanceRollups(input: {
  periodCode: string;
  requests: readonly ServiceRequestIntelligenceInput[];
  categories: readonly ServiceCategoryRecord[];
  resolutions: readonly ServiceResolutionPerfInput[];
  slaClocks: readonly ServiceSlaPerfInput[];
  repeatFailures: readonly Pick<
    DetectedRepeatFailureCluster,
    'ward' | 'region' | 'serviceCategoryCode' | 'relatedRequestRefs'
  >[];
  feedback: readonly CitizenFeedbackPerfInput[];
  usesDemonstrationStandards: boolean;
}): ComputedServicePerformanceRow[] {
  const catByCode = new Map(input.categories.map((c) => [c.code.toUpperCase(), c]));
  const resBySrId = new Map<string, ServiceResolutionPerfInput[]>();
  for (const r of input.resolutions) {
    const list = resBySrId.get(r.serviceRequestId) ?? [];
    list.push(r);
    resBySrId.set(r.serviceRequestId, list);
  }
  const slaBySrId = new Map<string, ServiceSlaPerfInput>();
  for (const c of input.slaClocks) {
    slaBySrId.set(c.entityId, c);
  }
  const fbBySrId = new Map<string, CitizenFeedbackPerfInput[]>();
  for (const f of input.feedback) {
    const list = fbBySrId.get(f.serviceRequestId) ?? [];
    list.push(f);
    fbBySrId.set(f.serviceRequestId, list);
  }

  const repeatRefsSet = new Set<string>();
  for (const rf of input.repeatFailures) {
    for (const ref of rf.relatedRequestRefs) repeatRefsSet.add(ref);
  }

  const buildMetricRow = (params: {
    scopeType: PerformanceScopeTypeCode;
    scopeKey: string;
    scopeLabel: string;
    orgUnitId: string | null;
    geoAreaId: string | null;
    serviceCategoryId: string | null;
    contractorRef: string | null;
    requests: readonly ServiceRequestIntelligenceInput[];
    resolutionsOverride?: readonly ServiceResolutionPerfInput[];
    repeatFailureCount: number;
  }): ComputedServicePerformanceRow => {
    const reqs = params.requests;
    const openBacklogCount = reqs.filter(
      (r) =>
        r.normalisedStatus !== 'resolved' &&
        r.normalisedStatus !== 'closed' &&
        r.normalisedStatus !== 'cancelled',
    ).length;
    const resolvedReqs = reqs.filter(
      (r) => r.normalisedStatus === 'resolved' || r.normalisedStatus === 'closed',
    );

    const resolutions = params.resolutionsOverride ?? reqs.flatMap((r) => resBySrId.get(r.id) ?? []);
    const reportedResolvedCount = resolutions.length;
    const verifiedResolvedCount = resolutions.filter((r) => r.verificationStatus === 'verified').length;
    const missingEvidenceCount = resolutions.filter(
      (r) => r.requiresCompletionEvidence && r.acceptedEvidenceCount < 1,
    ).length;

    const reopenedReqCount = reqs.filter((r) => r.normalisedStatus === 'reopened').length;
    const reopenedResCount = resolutions.filter(
      (r) => r.verificationStatus === 'reopened_after_verification',
    ).length;
    const reopenedCount = Math.max(reopenedReqCount, reopenedResCount);

    let slaEvaluatedCount = 0;
    let slaMetCount = 0;
    let demoFlag = input.usesDemonstrationStandards;
    for (const r of reqs) {
      const clk = slaBySrId.get(r.id);
      if (!clk) continue;
      if (clk.isDemonstrationTarget) demoFlag = true;
      if (clk.status === 'met' || clk.status === 'breached') {
        slaEvaluatedCount += 1;
        if (clk.status === 'met') slaMetCount += 1;
      }
    }

    let resMinutesSum = new Decimal(0);
    let resMinutesCount = 0;
    for (const r of resolvedReqs) {
      if (!r.resolvedAt) continue;
      const diffMs = Date.parse(r.resolvedAt) - Date.parse(r.reportedAt);
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        resMinutesSum = resMinutesSum.plus(Math.round(diffMs / 60_000));
        resMinutesCount += 1;
      }
    }

    const fbItems = reqs.flatMap((r) => fbBySrId.get(r.id) ?? []);
    let ratingSum = new Decimal(0);
    let confirmedYes = 0;
    let confirmedAnswered = 0;
    for (const f of fbItems) {
      ratingSum = ratingSum.plus(f.rating);
      if (f.resolutionConfirmedByCitizen !== null) {
        confirmedAnswered += 1;
        if (f.resolutionConfirmedByCitizen) confirmedYes += 1;
      }
    }

    return {
      periodCode: input.periodCode,
      scopeType: params.scopeType,
      scopeKey: params.scopeKey,
      scopeLabel: params.scopeLabel,
      orgUnitId: params.orgUnitId,
      geoAreaId: params.geoAreaId,
      serviceCategoryId: params.serviceCategoryId,
      contractorRef: params.contractorRef,
      totalRequests: reqs.length,
      openBacklogCount,
      resolvedCount: resolvedReqs.length,
      reportedResolvedCount,
      verifiedResolvedCount,
      verificationRatePct: pctOrNull(verifiedResolvedCount, reportedResolvedCount),
      slaEvaluatedCount,
      slaMetCount,
      slaCompliancePct: pctOrNull(slaMetCount, slaEvaluatedCount),
      avgResolutionMinutes: avgOrNull(resMinutesSum, resMinutesCount),
      reopenedCount,
      reopenRatePct: pctOrNull(reopenedCount, resolvedReqs.length + reopenedCount),
      repeatFailureCount: params.repeatFailureCount,
      missingEvidenceCount,
      avgCitizenRating: avgOrNull(ratingSum, fbItems.length),
      citizenFeedbackCount: fbItems.length,
      citizenConfirmationRatePct: pctOrNull(confirmedYes, confirmedAnswered),
      isDemonstrationStandards: demoFlag,
      isSynthetic:
        reqs.some((r) => r.isSynthetic) ||
        resolutions.some((r) => r.isSynthetic) ||
        fbItems.some((f) => f.isSynthetic),
    };
  };

  const rows: ComputedServicePerformanceRow[] = [];

  // 1. Municipality-wide
  rows.push(
    buildMetricRow({
      scopeType: 'municipality',
      scopeKey: 'municipality:all',
      scopeLabel: 'Municipality-Wide Service Delivery',
      orgUnitId: null,
      geoAreaId: null,
      serviceCategoryId: null,
      contractorRef: null,
      requests: input.requests,
      repeatFailureCount: input.repeatFailures.length,
    }),
  );

  // Group requests by Region, Ward, Department, Service Category
  const byRegion = new Map<string, ServiceRequestIntelligenceInput[]>();
  const byWard = new Map<string, ServiceRequestIntelligenceInput[]>();
  const byDept = new Map<string, ServiceRequestIntelligenceInput[]>();
  const byCat = new Map<string, ServiceRequestIntelligenceInput[]>();

  for (const r of input.requests) {
    const reg = (r.region ?? 'Unassigned Region').trim();
    byRegion.set(reg, [...(byRegion.get(reg) ?? []), r]);

    const ward = (r.ward ?? 'Unassigned Ward').trim();
    byWard.set(ward, [...(byWard.get(ward) ?? []), r]);

    const dept = (r.department ?? 'Unassigned Department').trim();
    byDept.set(dept, [...(byDept.get(dept) ?? []), r]);

    const resolvedCat = resolveServiceCategory(
      { serviceCategory: r.serviceCategory, serviceSubcategory: r.serviceSubcategory },
      input.categories,
    );
    const catCode = (resolvedCat?.code ?? r.serviceCategory).trim().toUpperCase();
    byCat.set(catCode, [...(byCat.get(catCode) ?? []), r]);
  }

  for (const [region, reqs] of [...byRegion.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push(
      buildMetricRow({
        scopeType: 'region',
        scopeKey: `region:${slugify(region)}`,
        scopeLabel: region,
        orgUnitId: null,
        geoAreaId: null,
        serviceCategoryId: null,
        contractorRef: null,
        requests: reqs,
        repeatFailureCount: input.repeatFailures.filter((rf) => (rf.region ?? 'Unassigned Region') === region)
          .length,
      }),
    );
  }

  for (const [ward, reqs] of [...byWard.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push(
      buildMetricRow({
        scopeType: 'ward',
        scopeKey: `ward:${slugify(ward)}`,
        scopeLabel: ward,
        orgUnitId: null,
        geoAreaId: reqs.find((r) => r.geoAreaId)?.geoAreaId ?? null,
        serviceCategoryId: null,
        contractorRef: null,
        requests: reqs,
        repeatFailureCount: input.repeatFailures.filter((rf) => (rf.ward ?? 'Unassigned Ward') === ward)
          .length,
      }),
    );
  }

  for (const [dept, reqs] of [...byDept.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push(
      buildMetricRow({
        scopeType: 'department',
        scopeKey: `department:${slugify(dept)}`,
        scopeLabel: dept,
        orgUnitId: reqs.find((r) => r.orgUnitId)?.orgUnitId ?? null,
        geoAreaId: null,
        serviceCategoryId: null,
        contractorRef: null,
        requests: reqs,
        repeatFailureCount: reqs.filter((r) => repeatRefsSet.has(r.externalReference)).length > 0 ? 1 : 0,
      }),
    );
  }

  for (const [catCode, reqs] of [...byCat.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const catRec = catByCode.get(catCode) ?? null;
    rows.push(
      buildMetricRow({
        scopeType: 'service_category',
        scopeKey: `category:${catCode}`,
        scopeLabel: catRec ? `${catRec.code} — ${catRec.name}` : catCode,
        orgUnitId: catRec?.defaultOrgUnitId ?? null,
        geoAreaId: null,
        serviceCategoryId: catRec?.id ?? null,
        contractorRef: null,
        requests: reqs,
        repeatFailureCount: input.repeatFailures.filter((rf) => rf.serviceCategoryCode === catCode).length,
      }),
    );
  }

  // 6. Contractor Completion Assurance rollups
  const reqById = new Map(input.requests.map((r) => [r.id, r]));
  const byContractor = new Map<string, { name: string; resolutions: ServiceResolutionPerfInput[] }>();
  for (const res of input.resolutions) {
    if (!res.contractorRef) continue;
    const key = res.contractorRef.trim().toUpperCase();
    const existing = byContractor.get(key) ?? {
      name: res.contractorName ?? key,
      resolutions: [],
    };
    existing.resolutions.push(res);
    byContractor.set(key, existing);
  }

  for (const [contractorRef, bundle] of [...byContractor.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const srIds = new Set(bundle.resolutions.map((r) => r.serviceRequestId));
    const contractorReqs = [...srIds]
      .map((id) => reqById.get(id))
      .filter((r): r is ServiceRequestIntelligenceInput => r !== undefined);

    rows.push(
      buildMetricRow({
        scopeType: 'contractor',
        scopeKey: `contractor:${slugify(contractorRef)}`,
        scopeLabel: `${contractorRef} — ${bundle.name}`,
        orgUnitId: null,
        geoAreaId: null,
        serviceCategoryId: null,
        contractorRef,
        requests: contractorReqs,
        resolutionsOverride: bundle.resolutions,
        repeatFailureCount: contractorReqs.filter((r) => repeatRefsSet.has(r.externalReference)).length,
      }),
    );
  }

  return rows;
}

// =============================================================================
// Geographic Service Intelligence with Small-Count Suppression (Phase 4 §16-17)
// =============================================================================

export interface GeographicWardFeature {
  ward: string;
  region: string;
  geoAreaId: string | null;
  centroidLat: number | null;
  centroidLng: number | null;
  totalRequests: number | null;
  openBacklogCount: number | null;
  breachedSlaCount: number | null;
  repeatFailureCount: number | null;
  verifiedResolutionCount: number | null;
  suppressedSmallCount: boolean;
  hotSpotLevel: 'low' | 'elevated' | 'critical' | 'suppressed';
}

export interface GeographicServiceIntelligenceReport {
  suppressionThreshold: number;
  smallCountSuppressionApplied: boolean;
  suppressedWardCount: number;
  wards: GeographicWardFeature[];
  privacyNotice: string;
}

function suppressCount(
  raw: number,
  applySuppression: boolean,
): { value: number | null; suppressed: boolean } {
  if (applySuppression && raw > 0 && raw < SMALL_COUNT_SUPPRESSION_THRESHOLD) {
    return { value: null, suppressed: true };
  }
  return { value: raw, suppressed: false };
}

/**
 * Aggregates service delivery spatial intelligence strictly to ward/region centroids — never emitting
 * individual household coordinates — and enforces small-count (`0 < n < 5`) suppression when enabled.
 */
export function buildGeographicServiceIntelligence(input: {
  requests: readonly ServiceRequestIntelligenceInput[];
  resolutions: readonly ServiceResolutionPerfInput[];
  slaClocks: readonly ServiceSlaPerfInput[];
  repeatFailures: readonly Pick<DetectedRepeatFailureCluster, 'ward'>[];
  applySmallCountSuppression: boolean;
}): GeographicServiceIntelligenceReport {
  const breachedSrIds = new Set(
    input.slaClocks.filter((c) => c.status === 'breached').map((c) => c.entityId),
  );
  const verifiedSrIds = new Set(
    input.resolutions.filter((r) => r.verificationStatus === 'verified').map((r) => r.serviceRequestId),
  );

  const byWard = new Map<string, ServiceRequestIntelligenceInput[]>();
  for (const r of input.requests) {
    const ward = (r.ward ?? 'Unassigned Ward').trim();
    byWard.set(ward, [...(byWard.get(ward) ?? []), r]);
  }

  let suppressedWardCount = 0;
  const wards: GeographicWardFeature[] = [];

  for (const [ward, reqs] of [...byWard.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const region = reqs.find((r) => r.region)?.region ?? 'Unassigned Region';
    const geoAreaId = reqs.find((r) => r.geoAreaId)?.geoAreaId ?? null;
    const coords = reqs.filter((r) => r.latitude !== null && r.longitude !== null);
    // Aggregated ward centroid rounded to ~1 km precision (2 decimal places ~1.1km) when suppressed so
    // individual residential properties can never be pinpointed on management maps (Phase 4 §16-17).
    const precision = input.applySmallCountSuppression ? 2 : 4;
    const centroidLat =
      coords.length > 0
        ? Number((coords.reduce((s, r) => s + (r.latitude ?? 0), 0) / coords.length).toFixed(precision))
        : null;
    const centroidLng =
      coords.length > 0
        ? Number((coords.reduce((s, r) => s + (r.longitude ?? 0), 0) / coords.length).toFixed(precision))
        : null;

    const rawTotal = reqs.length;
    const rawOpen = reqs.filter(
      (r) =>
        r.normalisedStatus !== 'resolved' &&
        r.normalisedStatus !== 'closed' &&
        r.normalisedStatus !== 'cancelled',
    ).length;
    const rawBreached = reqs.filter((r) => breachedSrIds.has(r.id)).length;
    const rawVerified = reqs.filter((r) => verifiedSrIds.has(r.id)).length;
    const rawRepeat = input.repeatFailures.filter((rf) => (rf.ward ?? 'Unassigned Ward') === ward).length;

    const sTotal = suppressCount(rawTotal, input.applySmallCountSuppression);
    const sOpen = suppressCount(rawOpen, input.applySmallCountSuppression);
    const sBreached = suppressCount(rawBreached, input.applySmallCountSuppression);
    const sRepeat = suppressCount(rawRepeat, input.applySmallCountSuppression);
    const sVerified = suppressCount(rawVerified, input.applySmallCountSuppression);

    const anySuppressed =
      sTotal.suppressed ||
      sOpen.suppressed ||
      sBreached.suppressed ||
      sRepeat.suppressed ||
      sVerified.suppressed;
    if (anySuppressed) suppressedWardCount += 1;

    const hotSpotLevel: GeographicWardFeature['hotSpotLevel'] = sOpen.suppressed
      ? 'suppressed'
      : rawBreached >= 2 || rawRepeat >= 2 || rawOpen >= 8
        ? 'critical'
        : rawOpen >= 3 || rawRepeat >= 1
          ? 'elevated'
          : 'low';

    wards.push({
      ward,
      region,
      geoAreaId,
      centroidLat,
      centroidLng,
      totalRequests: sTotal.value,
      openBacklogCount: sOpen.value,
      breachedSlaCount: sBreached.value,
      repeatFailureCount: sRepeat.value,
      verifiedResolutionCount: sVerified.value,
      suppressedSmallCount: anySuppressed,
      hotSpotLevel,
    });
  }

  return {
    suppressionThreshold: SMALL_COUNT_SUPPRESSION_THRESHOLD,
    smallCountSuppressionApplied: input.applySmallCountSuppression,
    suppressedWardCount,
    wards,
    privacyNotice: input.applySmallCountSuppression
      ? `Ward-level aggregated centroids only; counts below ${SMALL_COUNT_SUPPRESSION_THRESHOLD} are suppressed (POPIA & Phase 4 §16–17). No individual residential locations or complainant PII are displayed.`
      : 'Authorised operational ward view (zero complainant PII exposed; aggregated operational hotspots only).',
  };
}
