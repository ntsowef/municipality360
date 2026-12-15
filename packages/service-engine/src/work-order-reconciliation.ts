import { createHash } from 'node:crypto';

import { resolveEffectiveServiceStandard, resolveServiceCategory } from './intelligence.js';
import type {
  ServiceCategoryRecord,
  ServiceIndicatorSeverity,
  ServicePriorityCode,
  ServiceRequestIntelligenceInput,
  ServiceRequestIntelligenceReport,
  ServiceRequestStatusCode,
  ServiceStandardRecord,
} from './types.js';

export const WORK_ORDER_STATUSES = [
  'created',
  'scheduled',
  'dispatched',
  'in_progress',
  'on_hold',
  'completed',
  'verified',
  'closed',
  'reopened',
  'cancelled',
] as const;
export type WorkOrderStatusCode = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_FINDING_TYPES = [
  'missing_work_order',
  'duplicate_work_order',
  'status_inconsistency',
  'stale_work_order',
  'orphan_work_order',
  'missing_completion_evidence',
] as const;
export type WorkOrderFindingType = (typeof WORK_ORDER_FINDING_TYPES)[number];

const OPEN_SR_STATUSES = new Set<ServiceRequestStatusCode>([
  'open',
  'acknowledged',
  'assigned',
  'in_progress',
  'on_hold',
  'reopened',
]);

const CLOSED_SR_STATUSES = new Set<ServiceRequestStatusCode>(['resolved', 'closed']);

const OPEN_WO_STATUSES = new Set<WorkOrderStatusCode>([
  'created',
  'scheduled',
  'dispatched',
  'in_progress',
  'on_hold',
  'reopened',
]);

const COMPLETED_WO_STATUSES = new Set<WorkOrderStatusCode>(['completed', 'verified', 'closed']);

export interface ServiceWorkOrderInput {
  id: string;
  externalWorkOrderRef: string;
  serviceRequestId: string | null;
  relatedServiceRequestRefs: readonly string[];
  orgUnitId: string | null;
  responsibleDepartment: string | null;
  assignedTeamRef: string | null;
  workCategory: string;
  priority: ServicePriorityCode;
  normalisedStatus: WorkOrderStatusCode;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  sourceUpdatedAt: string | null;
  lastSourceEventAt: string | null;
  completionEvidenceRefs: readonly string[];
  isSynthetic: boolean;
}

export interface WorkOrderReconciliationFinding {
  findingFingerprint: string;
  findingType: WorkOrderFindingType;
  severity: ServiceIndicatorSeverity;
  serviceRequestId: string | null;
  serviceRequestRef: string | null;
  workOrderId: string | null;
  workOrderRef: string | null;
  relatedWorkOrderRefs: string[];
  summary: string;
  /** AGENTS.md C4: Always true — indicators for human operational review, never auto-dispatch/close. */
  indicatorOnly: true;
  evidence: Record<string, string | number | boolean | null>;
}

export interface WorkOrderReconciliationReport {
  asOf: string;
  syncGracePeriodMinutes: number;
  totalRequestsEvaluated: number;
  totalWorkOrdersEvaluated: number;
  matchedRequestCount: number;
  legitimateMultiWorkOrderCount: number;
  totalFindings: number;
  missingWorkOrderCount: number;
  duplicateWorkOrderCount: number;
  statusInconsistencyCount: number;
  staleWorkOrderCount: number;
  orphanWorkOrderCount: number;
  missingCompletionEvidenceCount: number;
  containsSyntheticData: boolean;
  findings: WorkOrderReconciliationFinding[];
}

export interface ServiceBacklogSnapshotRow {
  snapshotDate: string;
  scopeType: 'municipality' | 'service_category' | 'ward';
  scopeKey: string;
  scopeLabel: string;
  serviceCategoryId: string | null;
  totalOpenCount: number;
  lt24hCount: number;
  h24To72hCount: number;
  d3To7dCount: number;
  d7To30dCount: number;
  gt30dCount: number;
  missingWorkOrderCount: number;
  overdueCount: number;
  staleCount: number;
  reopenedCount: number;
  breachedSlaCount: number;
  approachingSlaCount: number;
  escalatedCount: number;
  isDemonstrationStandards: boolean;
  isSynthetic: boolean;
}

export interface WorkOrderGroundTruthItem {
  findingType: WorkOrderFindingType;
  targetRef: string;
}

export interface WorkOrderAccuracyMetrics {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
}

function norm(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function severityFromPriority(priority: ServicePriorityCode): ServiceIndicatorSeverity {
  if (priority === 'critical') return 'critical';
  if (priority === 'high') return 'high';
  if (priority === 'medium') return 'medium';
  return 'low';
}

export function computeWorkOrderFindingFingerprint(input: {
  findingType: WorkOrderFindingType;
  serviceRequestRef: string | null;
  workOrderRef: string | null;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        findingType: input.findingType,
        serviceRequestRef: input.serviceRequestRef ?? null,
        workOrderRef: input.workOrderRef ?? null,
      }),
    )
    .digest('hex');
}

/**
 * Deterministically reconciles canonical municipal service requests against canonical field work orders
 * (Phase 4 §7 & Sprint 5). All findings are strictly read-only indicators (`indicatorOnly: true`, AGENTS.md C4).
 *
 * Explicitly distinguishes legitimate multi-work-order incidents (where `allowsMultipleWorkOrders = true`
 * and work orders cover distinct work categories/crews) from duplicate work orders.
 */
export function reconcileServiceWorkOrders(input: {
  asOfIso: string;
  categories: readonly ServiceCategoryRecord[];
  standards: readonly ServiceStandardRecord[];
  requests: readonly ServiceRequestIntelligenceInput[];
  workOrders: readonly ServiceWorkOrderInput[];
  syncGracePeriodMinutes?: number;
}): WorkOrderReconciliationReport {
  const asOfMs = Date.parse(input.asOfIso);
  const syncGracePeriodMinutes = Math.max(0, input.syncGracePeriodMinutes ?? 60);

  const srById = new Map(input.requests.map((r) => [r.id, r]));
  const srByRef = new Map(input.requests.map((r) => [r.externalReference.toUpperCase(), r]));
  const wosBySrId = new Map<string, ServiceWorkOrderInput[]>();
  const orphanWorkOrders: ServiceWorkOrderInput[] = [];

  for (const wo of input.workOrders) {
    const linkedIds = new Set<string>();
    if (wo.serviceRequestId && srById.has(wo.serviceRequestId)) {
      linkedIds.add(wo.serviceRequestId);
    }
    for (const ref of wo.relatedServiceRequestRefs) {
      const matched = srByRef.get(ref.trim().toUpperCase());
      if (matched) {
        linkedIds.add(matched.id);
      }
    }

    if (linkedIds.size === 0) {
      orphanWorkOrders.push(wo);
    } else {
      for (const srId of linkedIds) {
        const list = wosBySrId.get(srId) ?? [];
        list.push(wo);
        wosBySrId.set(srId, list);
      }
    }
  }

  const findings: WorkOrderReconciliationFinding[] = [];
  let matchedRequestCount = 0;
  let legitimateMultiWorkOrderCount = 0;

  const sortedRequests = [...input.requests].sort((a, b) =>
    a.externalReference.localeCompare(b.externalReference),
  );

  for (const sr of sortedRequests) {
    const category = resolveServiceCategory(sr, input.categories);
    const standard = resolveEffectiveServiceStandard(category, sr.priority, sr.reportedAt, input.standards);
    const linkedWos = [...(wosBySrId.get(sr.id) ?? [])].sort((a, b) =>
      a.externalWorkOrderRef.localeCompare(b.externalWorkOrderRef),
    );
    const isSrOpen = OPEN_SR_STATUSES.has(sr.normalisedStatus);
    const isSrClosed = CLOSED_SR_STATUSES.has(sr.normalisedStatus);
    const ageMinutes = Math.max(0, Math.round((asOfMs - Date.parse(sr.reportedAt)) / 60_000));

    if (linkedWos.length > 0) {
      matchedRequestCount += 1;
    }

    // 1. Missing work order (open SR past grace period with zero linked WOs)
    if (isSrOpen && linkedWos.length === 0 && ageMinutes >= syncGracePeriodMinutes) {
      findings.push({
        findingFingerprint: computeWorkOrderFindingFingerprint({
          findingType: 'missing_work_order',
          serviceRequestRef: sr.externalReference,
          workOrderRef: null,
        }),
        findingType: 'missing_work_order',
        severity: severityFromPriority(sr.priority),
        serviceRequestId: sr.id,
        serviceRequestRef: sr.externalReference,
        workOrderId: null,
        workOrderRef: null,
        relatedWorkOrderRefs: [],
        summary: `Open service request ${sr.externalReference} (${category?.code ?? sr.serviceCategory}) has no linked field work order after ${ageMinutes}m (grace: ${syncGracePeriodMinutes}m).`,
        indicatorOnly: true,
        evidence: {
          ageMinutes,
          syncGracePeriodMinutes,
          resolvedCategoryCode: category?.code ?? null,
          normalisedStatus: sr.normalisedStatus,
        },
      });
    }

    // 2. Duplicate work orders vs Legitimate multi-work-order incidents
    const openWos = linkedWos.filter((w) => OPEN_WO_STATUSES.has(w.normalisedStatus));
    if (openWos.length >= 2) {
      const allowsMultiple = category?.allowsMultipleWorkOrders ?? true;
      const seenCrewCategoryKeys = new Set<string>();
      let hasSameCrewCategoryOverlap = false;
      for (const wo of openWos) {
        const key = `${norm(wo.workCategory)}::${norm(wo.assignedTeamRef)}`;
        if (seenCrewCategoryKeys.has(key)) {
          hasSameCrewCategoryOverlap = true;
          break;
        }
        seenCrewCategoryKeys.add(key);
      }

      if (!allowsMultiple || hasSameCrewCategoryOverlap) {
        const primaryWo = openWos[0];
        findings.push({
          findingFingerprint: computeWorkOrderFindingFingerprint({
            findingType: 'duplicate_work_order',
            serviceRequestRef: sr.externalReference,
            workOrderRef: primaryWo?.externalWorkOrderRef ?? null,
          }),
          findingType: 'duplicate_work_order',
          severity: 'high',
          serviceRequestId: sr.id,
          serviceRequestRef: sr.externalReference,
          workOrderId: primaryWo?.id ?? null,
          workOrderRef: primaryWo?.externalWorkOrderRef ?? null,
          relatedWorkOrderRefs: openWos.map((w) => w.externalWorkOrderRef),
          summary: !allowsMultiple
            ? `Service request ${sr.externalReference} has ${openWos.length} open work orders on single-work-order category '${category?.code ?? sr.serviceCategory}'.`
            : `Service request ${sr.externalReference} has ${openWos.length} overlapping open work orders assigned to the same work category/team.`,
          indicatorOnly: true,
          evidence: {
            openWorkOrderCount: openWos.length,
            allowsMultipleWorkOrders: allowsMultiple,
            hasSameCrewCategoryOverlap,
          },
        });
      } else {
        legitimateMultiWorkOrderCount += 1;
      }
    }

    // 3. Status inconsistency (SR closed while WO open, OR SR open while all WOs completed past grace)
    if (linkedWos.length > 0) {
      if (isSrClosed && openWos.length > 0) {
        const activeWo = openWos[0];
        findings.push({
          findingFingerprint: computeWorkOrderFindingFingerprint({
            findingType: 'status_inconsistency',
            serviceRequestRef: sr.externalReference,
            workOrderRef: activeWo?.externalWorkOrderRef ?? null,
          }),
          findingType: 'status_inconsistency',
          severity: 'high',
          serviceRequestId: sr.id,
          serviceRequestRef: sr.externalReference,
          workOrderId: activeWo?.id ?? null,
          workOrderRef: activeWo?.externalWorkOrderRef ?? null,
          relatedWorkOrderRefs: openWos.map((w) => w.externalWorkOrderRef),
          summary: `Service request ${sr.externalReference} is '${sr.normalisedStatus}' while ${openWos.length} linked work order(s) remain active (${openWos.map((w) => w.externalWorkOrderRef).join(', ')}).`,
          indicatorOnly: true,
          evidence: {
            direction: 'sr_closed_wo_open',
            srStatus: sr.normalisedStatus,
            activeWorkOrderCount: openWos.length,
          },
        });
      } else if (isSrOpen) {
        const nonCancelled = linkedWos.filter((w) => w.normalisedStatus !== 'cancelled');
        const allCompleted =
          nonCancelled.length > 0 && nonCancelled.every((w) => COMPLETED_WO_STATUSES.has(w.normalisedStatus));
        if (allCompleted) {
          const latestCompletedMs = nonCancelled
            .map((w) =>
              Date.parse(w.completedAt ?? w.lastSourceEventAt ?? w.sourceUpdatedAt ?? sr.reportedAt),
            )
            .reduce((acc, m) => Math.max(acc, m), 0);
          const minutesSinceCompletion = Math.max(0, Math.round((asOfMs - latestCompletedMs) / 60_000));
          if (minutesSinceCompletion >= syncGracePeriodMinutes) {
            const latestWo = nonCancelled[nonCancelled.length - 1];
            findings.push({
              findingFingerprint: computeWorkOrderFindingFingerprint({
                findingType: 'status_inconsistency',
                serviceRequestRef: sr.externalReference,
                workOrderRef: latestWo?.externalWorkOrderRef ?? null,
              }),
              findingType: 'status_inconsistency',
              severity: sr.normalisedStatus === 'reopened' ? 'high' : 'medium',
              serviceRequestId: sr.id,
              serviceRequestRef: sr.externalReference,
              workOrderId: latestWo?.id ?? null,
              workOrderRef: latestWo?.externalWorkOrderRef ?? null,
              relatedWorkOrderRefs: nonCancelled.map((w) => w.externalWorkOrderRef),
              summary: `Service request ${sr.externalReference} remains '${sr.normalisedStatus}' ${minutesSinceCompletion}m after all linked work order(s) were marked completed/closed.`,
              indicatorOnly: true,
              evidence: {
                direction: 'sr_open_wo_completed',
                srStatus: sr.normalisedStatus,
                minutesSinceCompletion,
                syncGracePeriodMinutes,
              },
            });
          }
        }
      }
    }

    // 4 & 5. Per-linked-WO checks: stale work order & missing completion evidence
    const staleThresholdHours = standard?.staleThresholdHours ?? 48;
    const requiresEvidence = category?.requiresCompletionEvidence ?? true;

    for (const wo of linkedWos) {
      if (OPEN_WO_STATUSES.has(wo.normalisedStatus)) {
        const lastActivityIso =
          wo.lastSourceEventAt ?? wo.sourceUpdatedAt ?? wo.startedAt ?? wo.scheduledAt ?? sr.reportedAt;
        const hoursInactive = Math.max(
          0,
          Math.round(((asOfMs - Date.parse(lastActivityIso)) / 3_600_000) * 10) / 10,
        );
        if (hoursInactive > staleThresholdHours) {
          findings.push({
            findingFingerprint: computeWorkOrderFindingFingerprint({
              findingType: 'stale_work_order',
              serviceRequestRef: sr.externalReference,
              workOrderRef: wo.externalWorkOrderRef,
            }),
            findingType: 'stale_work_order',
            severity: severityFromPriority(wo.priority),
            serviceRequestId: sr.id,
            serviceRequestRef: sr.externalReference,
            workOrderId: wo.id,
            workOrderRef: wo.externalWorkOrderRef,
            relatedWorkOrderRefs: [],
            summary: `Open work order ${wo.externalWorkOrderRef} (for ${sr.externalReference}) has had no update for ${hoursInactive}h (threshold: ${staleThresholdHours}h).`,
            indicatorOnly: true,
            evidence: {
              hoursInactive,
              staleThresholdHours,
              workOrderStatus: wo.normalisedStatus,
            },
          });
        }
      }

      if (
        COMPLETED_WO_STATUSES.has(wo.normalisedStatus) &&
        requiresEvidence &&
        wo.completionEvidenceRefs.length === 0
      ) {
        findings.push({
          findingFingerprint: computeWorkOrderFindingFingerprint({
            findingType: 'missing_completion_evidence',
            serviceRequestRef: sr.externalReference,
            workOrderRef: wo.externalWorkOrderRef,
          }),
          findingType: 'missing_completion_evidence',
          severity: 'medium',
          serviceRequestId: sr.id,
          serviceRequestRef: sr.externalReference,
          workOrderId: wo.id,
          workOrderRef: wo.externalWorkOrderRef,
          relatedWorkOrderRefs: [],
          summary: `Completed work order ${wo.externalWorkOrderRef} for ${sr.externalReference} has no attached completion evidence references (required by ${category?.code ?? sr.serviceCategory}).`,
          indicatorOnly: true,
          evidence: {
            workOrderStatus: wo.normalisedStatus,
            requiresCompletionEvidence: true,
            evidenceCount: 0,
          },
        });
      }
    }
  }

  // 6. Orphan work orders (unlinked to any known canonical service request)
  const sortedOrphans = [...orphanWorkOrders].sort((a, b) =>
    a.externalWorkOrderRef.localeCompare(b.externalWorkOrderRef),
  );
  for (const wo of sortedOrphans) {
    findings.push({
      findingFingerprint: computeWorkOrderFindingFingerprint({
        findingType: 'orphan_work_order',
        serviceRequestRef: null,
        workOrderRef: wo.externalWorkOrderRef,
      }),
      findingType: 'orphan_work_order',
      severity: 'medium',
      serviceRequestId: null,
      serviceRequestRef: null,
      workOrderId: wo.id,
      workOrderRef: wo.externalWorkOrderRef,
      relatedWorkOrderRefs: [...wo.relatedServiceRequestRefs],
      summary: `Work order ${wo.externalWorkOrderRef} does not link to any known canonical service request (referenced: ${wo.relatedServiceRequestRefs.join(', ') || 'none'}).`,
      indicatorOnly: true,
      evidence: {
        workOrderStatus: wo.normalisedStatus,
        workCategory: wo.workCategory,
        referencedCount: wo.relatedServiceRequestRefs.length,
      },
    });
  }

  const countType = (t: WorkOrderFindingType): number => findings.filter((f) => f.findingType === t).length;

  const containsSyntheticData =
    input.requests.some((r) => r.isSynthetic) || input.workOrders.some((w) => w.isSynthetic);

  return {
    asOf: input.asOfIso,
    syncGracePeriodMinutes,
    totalRequestsEvaluated: input.requests.length,
    totalWorkOrdersEvaluated: input.workOrders.length,
    matchedRequestCount,
    legitimateMultiWorkOrderCount,
    totalFindings: findings.length,
    missingWorkOrderCount: countType('missing_work_order'),
    duplicateWorkOrderCount: countType('duplicate_work_order'),
    statusInconsistencyCount: countType('status_inconsistency'),
    staleWorkOrderCount: countType('stale_work_order'),
    orphanWorkOrderCount: countType('orphan_work_order'),
    missingCompletionEvidenceCount: countType('missing_completion_evidence'),
    containsSyntheticData,
    findings,
  };
}

/**
 * Evaluates precision, recall, and F1 of Work Order reconciliation findings against labelled ground truth.
 */
export function evaluateServiceWorkOrderAccuracy(
  findings: readonly WorkOrderReconciliationFinding[],
  groundTruth: readonly WorkOrderGroundTruthItem[],
): WorkOrderAccuracyMetrics {
  const keyFor = (type: WorkOrderFindingType, ref: string): string => `${type}::${ref.toUpperCase()}`;
  const expectedSet = new Set(groundTruth.map((g) => keyFor(g.findingType, g.targetRef)));
  const actualSet = new Set(
    findings.map((f) =>
      keyFor(
        f.findingType,
        f.findingType === 'orphan_work_order'
          ? (f.workOrderRef ?? '')
          : (f.serviceRequestRef ?? f.workOrderRef ?? ''),
      ),
    ),
  );

  let truePositives = 0;
  let falsePositives = 0;
  for (const actual of actualSet) {
    if (expectedSet.has(actual)) truePositives += 1;
    else falsePositives += 1;
  }
  let falseNegatives = 0;
  for (const expected of expectedSet) {
    if (!actualSet.has(expected)) falseNegatives += 1;
  }

  const precision =
    truePositives + falsePositives === 0
      ? 1
      : Number((truePositives / (truePositives + falsePositives)).toFixed(4));
  const recall =
    truePositives + falseNegatives === 0
      ? 1
      : Number((truePositives / (truePositives + falseNegatives)).toFixed(4));
  const f1 =
    precision + recall === 0 ? 0 : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));

  return { truePositives, falsePositives, falseNegatives, precision, recall, f1 };
}

/**
 * Computes deterministic municipality-wide, per-category, and per-ward Service Backlog Snapshot rows
 * combining Sprint 4 intelligence, Sprint 5 work-order reconciliation, and Phase 3 SLA/escalation counts.
 */
export function computeServiceBacklogSnapshots(input: {
  snapshotDate: string;
  intelligence: ServiceRequestIntelligenceReport;
  reconciliation: WorkOrderReconciliationReport;
  categories: readonly ServiceCategoryRecord[];
  slaCounts?: {
    breachedByRequestId?: ReadonlySet<string>;
    approachingByRequestId?: ReadonlySet<string>;
    escalatedByRequestId?: ReadonlySet<string>;
  };
}): ServiceBacklogSnapshotRow[] {
  const categoryByCode = new Map(input.categories.map((c) => [c.code.toUpperCase(), c]));
  const missingWoSrIds = new Set(
    input.reconciliation.findings
      .filter((f) => f.findingType === 'missing_work_order' && f.serviceRequestId)
      .map((f) => f.serviceRequestId as string),
  );
  const breachedIds = input.slaCounts?.breachedByRequestId ?? new Set<string>();
  const approachingIds = input.slaCounts?.approachingByRequestId ?? new Set<string>();
  const escalatedIds = input.slaCounts?.escalatedByRequestId ?? new Set<string>();

  const buildRow = (
    scopeType: ServiceBacklogSnapshotRow['scopeType'],
    scopeKey: string,
    scopeLabel: string,
    serviceCategoryId: string | null,
    items: ServiceRequestIntelligenceReport['items'],
  ): ServiceBacklogSnapshotRow => {
    const open = items.filter((i) => i.isOpenBacklog);
    const hasInd = (item: ServiceRequestIntelligenceReport['items'][number], type: string): boolean =>
      item.indicators.some((ind) => ind.indicatorType === type);

    return {
      snapshotDate: input.snapshotDate,
      scopeType,
      scopeKey,
      scopeLabel,
      serviceCategoryId,
      totalOpenCount: open.length,
      lt24hCount: open.filter((i) => i.ageingBucket === 'lt_24h').length,
      h24To72hCount: open.filter((i) => i.ageingBucket === 'h24_to_72h').length,
      d3To7dCount: open.filter((i) => i.ageingBucket === 'd3_to_7d').length,
      d7To30dCount: open.filter((i) => i.ageingBucket === 'd7_to_30d').length,
      gt30dCount: open.filter((i) => i.ageingBucket === 'gt_30d').length,
      missingWorkOrderCount: open.filter((i) => missingWoSrIds.has(i.requestId)).length,
      overdueCount: open.filter((i) => hasInd(i, 'overdue_incident')).length,
      staleCount: open.filter((i) => hasInd(i, 'stale_request')).length,
      reopenedCount: open.filter((i) => hasInd(i, 'reopened_incident')).length,
      breachedSlaCount: open.filter((i) => breachedIds.has(i.requestId)).length,
      approachingSlaCount: open.filter((i) => approachingIds.has(i.requestId)).length,
      escalatedCount: open.filter((i) => escalatedIds.has(i.requestId)).length,
      isDemonstrationStandards: input.intelligence.usesDemonstrationStandards,
      isSynthetic: input.intelligence.containsSyntheticData,
    };
  };

  const rows: ServiceBacklogSnapshotRow[] = [
    buildRow('municipality', 'municipality:all', 'Municipality-Wide Backlog', null, input.intelligence.items),
  ];

  const byCategory = new Map<string, ServiceRequestIntelligenceReport['items']>();
  const byWard = new Map<string, ServiceRequestIntelligenceReport['items']>();

  for (const item of input.intelligence.items) {
    if (!item.isOpenBacklog) continue;
    const catKey = (item.resolvedCategoryCode ?? item.serviceCategory).trim().toUpperCase();
    const catList = byCategory.get(catKey) ?? [];
    catList.push(item);
    byCategory.set(catKey, catList);

    const wardKey = (item.ward ?? 'Unassigned Ward').trim();
    const wardList = byWard.get(wardKey) ?? [];
    wardList.push(item);
    byWard.set(wardKey, wardList);
  }

  for (const [catCode, items] of [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const catRecord = categoryByCode.get(catCode) ?? null;
    rows.push(
      buildRow(
        'service_category',
        `category:${catCode}`,
        catRecord ? `${catRecord.code} — ${catRecord.name}` : catCode,
        catRecord?.id ?? null,
        items,
      ),
    );
  }

  for (const [wardLabel, items] of [...byWard.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const slug =
      wardLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'unassigned';
    rows.push(buildRow('ward', `ward:${slug}`, wardLabel, null, items));
  }

  return rows;
}
