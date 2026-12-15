import { createHash } from 'node:crypto';

import type {
  BacklogAgeingBucket,
  BacklogAgeingBucketCount,
  DepartmentRoutingSummary,
  ServiceCategoryRecord,
  ServiceIndicatorSeverity,
  ServicePriorityCode,
  ServiceRequestIndicator,
  ServiceRequestIntelligenceInput,
  ServiceRequestIntelligenceItem,
  ServiceRequestIntelligenceReport,
  ServiceRequestStatusCode,
  ServiceRoutingConfigRecord,
  ServiceSlaClockMode,
  ServiceStandardRecord,
  WardRequestSummary,
} from './types.js';

const OPEN_STATUSES = new Set<ServiceRequestStatusCode>([
  'open',
  'acknowledged',
  'assigned',
  'in_progress',
  'on_hold',
  'reopened',
]);

const CLOSED_OR_RESOLVED_STATUSES = new Set<ServiceRequestStatusCode>(['resolved', 'closed']);

const EARTH_RADIUS_METERS = 6_371_000;

const BUCKET_LABELS: Record<BacklogAgeingBucket, string> = {
  lt_24h: '< 24 hours',
  h24_to_72h: '24 – 72 hours',
  d3_to_7d: '3 – 7 days',
  d7_to_30d: '7 – 30 days',
  gt_30d: '> 30 days',
};

/** Computes a deterministic SHA-256 hash for a municipal service standard specification. */
export function computeServiceStandardSha256(input: {
  standardCode: string;
  serviceCategoryId: string;
  priority: ServicePriorityCode;
  acknowledgementTargetMinutes: number;
  responseTargetMinutes: number;
  resolutionTargetMinutes: number;
  staleThresholdHours: number;
  clockMode: ServiceSlaClockMode;
  effectiveFrom: string;
  effectiveTo: string | null;
  councilResolutionRef: string | null;
  isDemonstrationTarget: boolean;
}): string {
  const payload = JSON.stringify({
    acknowledgementTargetMinutes: input.acknowledgementTargetMinutes,
    clockMode: input.clockMode,
    councilResolutionRef: input.councilResolutionRef ?? null,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo ?? null,
    isDemonstrationTarget: input.isDemonstrationTarget,
    priority: input.priority,
    resolutionTargetMinutes: input.resolutionTargetMinutes,
    responseTargetMinutes: input.responseTargetMinutes,
    serviceCategoryId: input.serviceCategoryId,
    staleThresholdHours: input.staleThresholdHours,
    standardCode: input.standardCode.toUpperCase(),
  });
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Checks whether two half-open effective-date windows `[effectiveFrom, effectiveTo)` overlap.
 * Matches PostgreSQL `daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[)') &&`.
 */
export function doStandardWindowsOverlap(
  a: { effectiveFrom: string; effectiveTo: string | null },
  b: { effectiveFrom: string; effectiveTo: string | null },
): boolean {
  const aStartsBeforeBEnds = b.effectiveTo === null || a.effectiveFrom < b.effectiveTo;
  const bStartsBeforeAEnds = a.effectiveTo === null || b.effectiveFrom < a.effectiveTo;
  return aStartsBeforeBEnds && bStartsBeforeAEnds;
}

/** WGS 84 great-circle distance in metres between two decimal-degree points. */
export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_METERS * c * 100) / 100;
}

function normaliseToken(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Resolves a canonical service request's free-text category/subcategory against the active ServiceCategory catalogue. */
export function resolveServiceCategory(
  request: Pick<ServiceRequestIntelligenceInput, 'serviceCategory' | 'serviceSubcategory'>,
  categories: readonly ServiceCategoryRecord[],
): ServiceCategoryRecord | null {
  const active = categories.filter((c) => c.isActive);
  const byCode = new Map(active.map((c) => [c.code.toUpperCase(), c]));

  // Subcategory takes precedence (exact code first, then normalised name) so specific child SLAs/routing win.
  const subUpper = request.serviceSubcategory?.trim().toUpperCase();
  if (subUpper && byCode.has(subUpper)) {
    return byCode.get(subUpper) ?? null;
  }

  const subNorm = normaliseToken(request.serviceSubcategory);
  if (subNorm) {
    const bySubName = active.find((c) => normaliseToken(c.name) === subNorm);
    if (bySubName) return bySubName;
  }

  const catUpper = request.serviceCategory.trim().toUpperCase();
  if (byCode.has(catUpper)) {
    return byCode.get(catUpper) ?? null;
  }

  const catNorm = normaliseToken(request.serviceCategory);
  if (catNorm) {
    const byName = active.find((c) => normaliseToken(c.name) === catNorm);
    if (byName) return byName;
    const byDomain = active.find((c) => c.parentId === null && normaliseToken(c.domain) === catNorm);
    if (byDomain) return byDomain;
  }

  return null;
}

/** Resolves the active effective-dated ServiceStandard covering `reportedAtIso` (subcategory first, parent fallback). */
export function resolveEffectiveServiceStandard(
  category: ServiceCategoryRecord | null,
  priority: ServicePriorityCode,
  reportedAtIso: string,
  standards: readonly ServiceStandardRecord[],
): ServiceStandardRecord | null {
  if (!category) return null;
  const reportedDate = reportedAtIso.slice(0, 10);

  const matchForCategory = (categoryId: string): ServiceStandardRecord | null => {
    const matches = standards.filter(
      (s) =>
        s.isActive &&
        s.serviceCategoryId === categoryId &&
        s.priority === priority &&
        s.effectiveFrom <= reportedDate &&
        (s.effectiveTo === null || reportedDate < s.effectiveTo),
    );
    if (matches.length === 0) return null;
    matches.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return matches[0] ?? null;
  };

  return matchForCategory(category.id) ?? (category.parentId ? matchForCategory(category.parentId) : null);
}

export interface ResolvedRoutingExpectation {
  routingConfigCode: string | null;
  expectedOrgUnitId: string | null;
  expectedDepartment: string | null;
}

/**
 * Resolves the authoritative expected OrgUnit and department using deterministic specificity precedence:
 * 1. (category + geoArea + priority)
 * 2. (category + geoArea + wildcard priority)
 * 3. (category + wildcard geoArea + priority)
 * 4. (category + wildcard geoArea + wildcard priority)
 * 5. Same 1–4 against parent category (if subcategory)
 * 6. Fallback to category.defaultOrgUnitId / category.expectedRoutingDepartment (then parent).
 */
export function resolveExpectedRouting(
  category: ServiceCategoryRecord | null,
  parentCategory: ServiceCategoryRecord | null,
  geoAreaId: string | null,
  priority: ServicePriorityCode,
  routingConfigs: readonly ServiceRoutingConfigRecord[],
): ResolvedRoutingExpectation {
  if (!category) {
    return { routingConfigCode: null, expectedOrgUnitId: null, expectedDepartment: null };
  }

  const activeConfigs = routingConfigs.filter((r) => r.isActive);

  const pickForCategory = (catId: string): ServiceRoutingConfigRecord | null => {
    const candidates = activeConfigs.filter((r) => r.serviceCategoryId === catId);
    if (candidates.length === 0) return null;

    const matchers: Array<(r: ServiceRoutingConfigRecord) => boolean> = [];
    if (geoAreaId) {
      matchers.push((r) => r.geoAreaId === geoAreaId && r.priority === priority);
      matchers.push((r) => r.geoAreaId === geoAreaId && r.priority === null);
    }
    matchers.push((r) => r.geoAreaId === null && r.priority === priority);
    matchers.push((r) => r.geoAreaId === null && r.priority === null);

    for (const pred of matchers) {
      const matched = candidates.filter(pred);
      if (matched.length > 0) {
        matched.sort((a, b) => a.routingCode.localeCompare(b.routingCode));
        return matched[0] ?? null;
      }
    }
    return null;
  };

  const matchedConfig =
    pickForCategory(category.id) ?? (parentCategory ? pickForCategory(parentCategory.id) : null);

  if (matchedConfig) {
    return {
      routingConfigCode: matchedConfig.routingCode,
      expectedOrgUnitId: matchedConfig.orgUnitId,
      expectedDepartment: matchedConfig.responsibleDepartment,
    };
  }

  return {
    routingConfigCode: null,
    expectedOrgUnitId: category.defaultOrgUnitId ?? parentCategory?.defaultOrgUnitId ?? null,
    expectedDepartment:
      category.expectedRoutingDepartment ?? parentCategory?.expectedRoutingDepartment ?? null,
  };
}

export function classifyBacklogAgeingBucket(ageMinutes: number): BacklogAgeingBucket {
  const hours = ageMinutes / 60;
  if (hours < 24) return 'lt_24h';
  if (hours < 72) return 'h24_to_72h';
  if (hours < 24 * 7) return 'd3_to_7d';
  if (hours < 24 * 30) return 'd7_to_30d';
  return 'gt_30d';
}

function severityForPriority(priority: ServicePriorityCode): ServiceIndicatorSeverity {
  if (priority === 'critical') return 'critical';
  if (priority === 'high') return 'high';
  if (priority === 'medium') return 'medium';
  return 'low';
}

/**
 * Evaluates M360 Service Request Intelligence deterministically over canonical service requests.
 * All outputs are strictly read-only indicators for human review (`indicatorOnly: true`, AGENTS.md C4).
 */
export function evaluateServiceRequestIntelligence(input: {
  asOfIso: string;
  categories: readonly ServiceCategoryRecord[];
  standards: readonly ServiceStandardRecord[];
  routingConfigs: readonly ServiceRoutingConfigRecord[];
  requests: readonly ServiceRequestIntelligenceInput[];
}): ServiceRequestIntelligenceReport {
  const asOfMs = Date.parse(input.asOfIso);
  const categoryById = new Map(input.categories.map((c) => [c.id, c]));

  const sortedRequests = [...input.requests].sort((a, b) => {
    const diff = Date.parse(a.reportedAt) - Date.parse(b.reportedAt);
    return diff !== 0 ? diff : a.externalReference.localeCompare(b.externalReference);
  });

  // Pre-resolve categories, standards, and routing for each request.
  const prepared = sortedRequests.map((req) => {
    const category = resolveServiceCategory(req, input.categories);
    const parentCategory = category?.parentId ? (categoryById.get(category.parentId) ?? null) : null;
    const standard = resolveEffectiveServiceStandard(category, req.priority, req.reportedAt, input.standards);
    const routing = resolveExpectedRouting(
      category,
      parentCategory,
      req.geoAreaId,
      req.priority,
      input.routingConfigs,
    );
    const reportedMs = Date.parse(req.reportedAt);
    const resolvedMs = req.resolvedAt ? Date.parse(req.resolvedAt) : null;
    const endMs =
      CLOSED_OR_RESOLVED_STATUSES.has(req.normalisedStatus) && resolvedMs !== null ? resolvedMs : asOfMs;
    const elapsedMinutes = Math.max(0, Math.round((endMs - reportedMs) / 60_000));

    const lastEventMs = Math.max(
      Date.parse(req.lastSourceEventAt),
      req.sourceUpdatedAt ? Date.parse(req.sourceUpdatedAt) : 0,
      reportedMs,
    );
    const hoursSinceLastEvent = Math.max(0, Math.round(((asOfMs - lastEventMs) / 3_600_000) * 10) / 10);
    const isOpenBacklog = OPEN_STATUSES.has(req.normalisedStatus);
    const ageingBucket = isOpenBacklog ? classifyBacklogAgeingBucket(elapsedMinutes) : null;

    return {
      req,
      category,
      parentCategory,
      standard,
      routing,
      reportedMs,
      resolvedMs,
      elapsedMinutes,
      hoursSinceLastEvent,
      isOpenBacklog,
      ageingBucket,
      indicators: [] as ServiceRequestIndicator[],
    };
  });

  // 1. Per-request checks: incorrect routing, reopened, stale, overdue.
  for (const entry of prepared) {
    const { req, standard, routing, elapsedMinutes, hoursSinceLastEvent, isOpenBacklog } = entry;
    const isDemoStd = standard?.isDemonstrationTarget ?? true;

    // Incorrect routing detection
    if (routing.expectedOrgUnitId || routing.expectedDepartment) {
      const orgUnitMismatch =
        routing.expectedOrgUnitId !== null &&
        req.orgUnitId !== null &&
        req.orgUnitId !== routing.expectedOrgUnitId;
      const deptMismatch =
        routing.expectedDepartment !== null &&
        req.department !== null &&
        normaliseToken(req.department) !== normaliseToken(routing.expectedDepartment);
      const missingRoutingAssignment =
        isOpenBacklog && req.orgUnitId === null && normaliseToken(req.department) === '';

      if (orgUnitMismatch || deptMismatch || missingRoutingAssignment) {
        entry.indicators.push({
          indicatorType: 'incorrect_routing',
          severity: severityForPriority(req.priority),
          summary: missingRoutingAssignment
            ? `Open request ${req.externalReference} has no assigned department; expected ${routing.expectedDepartment ?? 'configured OrgUnit'}.`
            : `Request ${req.externalReference} routed to '${req.department ?? req.orgUnitId ?? 'unassigned'}' instead of configured '${routing.expectedDepartment ?? routing.expectedOrgUnitId ?? 'expected unit'}'.`,
          indicatorOnly: true,
          isDemonstrationStandard: isDemoStd,
          clusterId: null,
          relatedExternalRefs: [],
          evidence: {
            actualDepartment: req.department,
            expectedDepartment: routing.expectedDepartment,
            actualOrgUnitId: req.orgUnitId,
            expectedOrgUnitId: routing.expectedOrgUnitId,
            routingConfigCode: routing.routingConfigCode,
          },
        });
      }
    }

    // Reopened incident tracking
    if (req.normalisedStatus === 'reopened') {
      entry.indicators.push({
        indicatorType: 'reopened_incident',
        severity: req.priority === 'critical' ? 'critical' : 'high',
        summary: `Request ${req.externalReference} was reopened after prior resolution and requires quality review.`,
        indicatorOnly: true,
        isDemonstrationStandard: isDemoStd,
        clusterId: null,
        relatedExternalRefs: [],
        evidence: {
          normalisedStatus: req.normalisedStatus,
          elapsedMinutes,
        },
      });
    }

    // Stale open request indicator
    if (isOpenBacklog && standard && hoursSinceLastEvent > standard.staleThresholdHours) {
      entry.indicators.push({
        indicatorType: 'stale_request',
        severity: req.priority === 'critical' || req.priority === 'high' ? 'high' : 'medium',
        summary: `Open request ${req.externalReference} has had no source update for ${hoursSinceLastEvent}h (stale threshold: ${standard.staleThresholdHours}h).`,
        indicatorOnly: true,
        isDemonstrationStandard: isDemoStd,
        clusterId: null,
        relatedExternalRefs: [],
        evidence: {
          hoursSinceLastEvent,
          staleThresholdHours: standard.staleThresholdHours,
          standardCode: standard.standardCode,
        },
      });
    }

    // Overdue incident indicator
    if (standard && elapsedMinutes > standard.resolutionTargetMinutes) {
      const overshootMinutes = elapsedMinutes - standard.resolutionTargetMinutes;
      entry.indicators.push({
        indicatorType: 'overdue_incident',
        severity: severityForPriority(req.priority),
        summary: isOpenBacklog
          ? `Open request ${req.externalReference} exceeds ${standard.standardCode} resolution target (${elapsedMinutes}m elapsed vs ${standard.resolutionTargetMinutes}m target).`
          : `Resolved request ${req.externalReference} exceeded ${standard.standardCode} resolution target by ${overshootMinutes}m.`,
        indicatorOnly: true,
        isDemonstrationStandard: isDemoStd,
        clusterId: null,
        relatedExternalRefs: [],
        evidence: {
          elapsedMinutes,
          resolutionTargetMinutes: standard.resolutionTargetMinutes,
          overshootMinutes,
          standardCode: standard.standardCode,
          isDemonstrationTarget: standard.isDemonstrationTarget,
        },
      });
    }
  }

  // 2. Pairwise spatial + temporal comparison for Potential Duplicate Clusters vs Legitimate Repeat Complaints.
  // Group by resolved category code (or normalised raw serviceCategory) so only same-category incidents compare.
  const groupsByCategory = new Map<string, typeof prepared>();
  for (const entry of prepared) {
    const key =
      entry.category?.code ?? normaliseToken(entry.req.serviceSubcategory || entry.req.serviceCategory);
    const arr = groupsByCategory.get(key) ?? [];
    arr.push(entry);
    groupsByCategory.set(key, arr);
  }

  const duplicateClusterIds = new Set<string>();

  for (const [catKey, entries] of groupsByCategory.entries()) {
    if (entries.length < 2) continue;

    // 2a. Potential duplicate clusters among OPEN requests within radius & window
    const openEntries = entries.filter((e) => e.isOpenBacklog);
    const parentUnion = new Map<string, string>();
    const findRoot = (id: string): string => {
      const p = parentUnion.get(id) ?? id;
      if (p === id) return id;
      const root = findRoot(p);
      parentUnion.set(id, root);
      return root;
    };
    const unionIds = (a: string, b: string): void => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra !== rb) {
        parentUnion.set(rb, ra);
      }
    };

    const pairDistances = new Map<string, number>();

    for (let i = 0; i < openEntries.length; i += 1) {
      const left = openEntries[i];
      if (!left) continue;
      const radiusMeters = left.category?.duplicateRadiusMeters ?? 50;
      const windowHours = left.category?.duplicateWindowHours ?? 24;

      for (let j = i + 1; j < openEntries.length; j += 1) {
        const right = openEntries[j];
        if (!right) continue;
        const hoursApart = Math.abs(right.reportedMs - left.reportedMs) / 3_600_000;
        if (hoursApart > windowHours) continue;

        let spatiallyClose = false;
        let distMeters: number | null = null;
        if (
          left.req.latitude !== null &&
          left.req.longitude !== null &&
          right.req.latitude !== null &&
          right.req.longitude !== null
        ) {
          distMeters = haversineDistanceMeters(
            left.req.latitude,
            left.req.longitude,
            right.req.latitude,
            right.req.longitude,
          );
          spatiallyClose = distMeters <= radiusMeters;
        } else if (
          left.req.assetReferenceId !== null &&
          left.req.assetReferenceId === right.req.assetReferenceId
        ) {
          spatiallyClose = true;
          distMeters = 0;
        }

        if (spatiallyClose) {
          unionIds(left.req.id, right.req.id);
          if (distMeters !== null) {
            pairDistances.set(`${left.req.id}:${right.req.id}`, distMeters);
          }
        }
      }
    }

    const clusters = new Map<string, typeof openEntries>();
    for (const item of openEntries) {
      const root = findRoot(item.req.id);
      const bucket = clusters.get(root) ?? [];
      bucket.push(item);
      clusters.set(root, bucket);
    }

    for (const members of clusters.values()) {
      if (members.length < 2) continue;
      members.sort(
        (a, b) =>
          a.reportedMs - b.reportedMs || a.req.externalReference.localeCompare(b.req.externalReference),
      );
      const anchor = members[0];
      if (!anchor) continue;
      const clusterId = `DUP-${catKey}-${anchor.req.externalReference}`;
      duplicateClusterIds.add(clusterId);

      for (const member of members) {
        const peers = members.filter((m) => m.req.id !== member.req.id).map((m) => m.req.externalReference);
        const minDist = members
          .filter((m) => m.req.id !== member.req.id)
          .map(
            (m) =>
              pairDistances.get(`${member.req.id}:${m.req.id}`) ??
              pairDistances.get(`${m.req.id}:${member.req.id}`) ??
              0,
          )
          .reduce((acc, d) => Math.min(acc, d), Number.POSITIVE_INFINITY);

        member.indicators.push({
          indicatorType: 'potential_duplicate_cluster',
          severity: 'medium',
          summary: `Open request ${member.req.externalReference} is within ${member.category?.duplicateRadiusMeters ?? 50}m and ${member.category?.duplicateWindowHours ?? 24}h of ${peers.length} open peer request(s) in ${catKey} (review before linking — never auto-closed).`,
          indicatorOnly: true,
          isDemonstrationStandard: member.standard?.isDemonstrationTarget ?? true,
          clusterId,
          relatedExternalRefs: peers,
          evidence: {
            clusterSize: members.length,
            nearestDistanceMeters: Number.isFinite(minDist) ? minDist : 0,
            duplicateRadiusMeters: member.category?.duplicateRadiusMeters ?? 50,
            duplicateWindowHours: member.category?.duplicateWindowHours ?? 24,
          },
        });
      }
    }

    // 2b. Legitimate Repeat Complaints: reported AFTER a prior resolved/closed incident (or beyond duplicateWindowHours)
    // on the same asset OR within spatial duplicateRadiusMeters. Never conflated with open duplicate clusters!
    for (let i = 1; i < entries.length; i += 1) {
      const current = entries[i];
      if (!current) continue;
      const radiusMeters = current.category?.duplicateRadiusMeters ?? 50;
      const windowHours = current.category?.duplicateWindowHours ?? 24;

      const priorMatches: Array<{ ref: string; hoursBetween: number; distanceMeters: number | null }> = [];
      for (let j = 0; j < i; j += 1) {
        const prior = entries[j];
        if (!prior) continue;

        const sameAsset =
          current.req.assetReferenceId !== null &&
          current.req.assetReferenceId === prior.req.assetReferenceId;
        let distMeters: number | null = null;
        let sameLocation = false;
        if (
          current.req.latitude !== null &&
          current.req.longitude !== null &&
          prior.req.latitude !== null &&
          prior.req.longitude !== null
        ) {
          distMeters = haversineDistanceMeters(
            current.req.latitude,
            current.req.longitude,
            prior.req.latitude,
            prior.req.longitude,
          );
          sameLocation = distMeters <= radiusMeters;
        }
        if (!sameAsset && !sameLocation) continue;

        const hoursBetween = Math.round(((current.reportedMs - prior.reportedMs) / 3_600_000) * 10) / 10;
        const priorResolvedBeforeCurrent =
          CLOSED_OR_RESOLVED_STATUSES.has(prior.req.normalisedStatus) &&
          (prior.resolvedMs === null || prior.resolvedMs <= current.reportedMs);
        const outsideDuplicateWindow = hoursBetween > windowHours;

        if (priorResolvedBeforeCurrent || outsideDuplicateWindow) {
          priorMatches.push({
            ref: prior.req.externalReference,
            hoursBetween,
            distanceMeters: distMeters,
          });
        }
      }

      if (priorMatches.length > 0) {
        const latestPrior = priorMatches[priorMatches.length - 1];
        current.indicators.push({
          indicatorType: 'legitimate_repeat_complaint',
          severity: current.req.priority === 'critical' ? 'critical' : 'high',
          summary: `Legitimate repeat complaint ${current.req.externalReference} follows ${priorMatches.length} prior resolved/historical incident(s) at the same asset/location (latest: ${latestPrior?.ref ?? 'prior'}, ${latestPrior?.hoursBetween ?? 0}h later).`,
          indicatorOnly: true,
          isDemonstrationStandard: current.standard?.isDemonstrationTarget ?? true,
          clusterId: null,
          relatedExternalRefs: priorMatches.map((m) => m.ref),
          evidence: {
            priorIncidentCount: priorMatches.length,
            hoursSincePriorReport: latestPrior?.hoursBetween ?? 0,
            distanceMeters: latestPrior?.distanceMeters ?? null,
            allowsMultipleWorkOrders: current.category?.allowsMultipleWorkOrders ?? true,
          },
        });
      }
    }
  }

  // 3. Assemble rollups & report
  const ageingCounts = new Map<BacklogAgeingBucket, number>([
    ['lt_24h', 0],
    ['h24_to_72h', 0],
    ['d3_to_7d', 0],
    ['d7_to_30d', 0],
    ['gt_30d', 0],
  ]);
  const deptMap = new Map<string, DepartmentRoutingSummary>();
  const wardMap = new Map<string, WardRequestSummary>();

  let openBacklogCount = 0;
  let resolvedCount = 0;
  let requestsWithIndicatorsCount = 0;
  let incorrectRoutingCount = 0;
  let potentialDuplicateCount = 0;
  let legitimateRepeatCount = 0;
  let staleRequestCount = 0;
  let overdueIncidentCount = 0;
  let reopenedIncidentCount = 0;
  let usesDemonstrationStandards = false;
  let containsSyntheticData = false;

  const items: ServiceRequestIntelligenceItem[] = prepared.map((entry) => {
    const {
      req,
      category,
      standard,
      routing,
      elapsedMinutes,
      hoursSinceLastEvent,
      isOpenBacklog,
      ageingBucket,
    } = entry;
    if (isOpenBacklog) {
      openBacklogCount += 1;
      if (ageingBucket) {
        ageingCounts.set(ageingBucket, (ageingCounts.get(ageingBucket) ?? 0) + 1);
      }
    }
    if (CLOSED_OR_RESOLVED_STATUSES.has(req.normalisedStatus)) {
      resolvedCount += 1;
    }
    if (entry.indicators.length > 0) {
      requestsWithIndicatorsCount += 1;
    }
    if (standard?.isDemonstrationTarget) {
      usesDemonstrationStandards = true;
    }
    if (req.isSynthetic) {
      containsSyntheticData = true;
    }

    const hasType = (t: ServiceRequestIndicator['indicatorType']): boolean =>
      entry.indicators.some((ind) => ind.indicatorType === t);

    const isIncorrectRouting = hasType('incorrect_routing');
    const isDuplicate = hasType('potential_duplicate_cluster');
    const isRepeat = hasType('legitimate_repeat_complaint');
    const isStale = hasType('stale_request');
    const isOverdue = hasType('overdue_incident');
    const isReopened = hasType('reopened_incident');

    if (isIncorrectRouting) incorrectRoutingCount += 1;
    if (isDuplicate) potentialDuplicateCount += 1;
    if (isRepeat) legitimateRepeatCount += 1;
    if (isStale) staleRequestCount += 1;
    if (isOverdue) overdueIncidentCount += 1;
    if (isReopened) reopenedIncidentCount += 1;

    const deptKey = req.department?.trim() || 'Unassigned Department';
    const deptRow = deptMap.get(deptKey) ?? {
      department: deptKey,
      totalRequests: 0,
      openBacklogCount: 0,
      incorrectRoutingCount: 0,
      overdueCount: 0,
      staleCount: 0,
    };
    deptRow.totalRequests += 1;
    if (isOpenBacklog) deptRow.openBacklogCount += 1;
    if (isIncorrectRouting) deptRow.incorrectRoutingCount += 1;
    if (isOverdue) deptRow.overdueCount += 1;
    if (isStale) deptRow.staleCount += 1;
    deptMap.set(deptKey, deptRow);

    const wardKey = req.ward?.trim() || 'Unassigned Ward';
    const wardRow = wardMap.get(wardKey) ?? {
      ward: wardKey,
      region: req.region,
      totalRequests: 0,
      openBacklogCount: 0,
      overdueCount: 0,
      potentialDuplicateCount: 0,
      legitimateRepeatCount: 0,
    };
    wardRow.totalRequests += 1;
    if (isOpenBacklog) wardRow.openBacklogCount += 1;
    if (isOverdue) wardRow.overdueCount += 1;
    if (isDuplicate) wardRow.potentialDuplicateCount += 1;
    if (isRepeat) wardRow.legitimateRepeatCount += 1;
    wardMap.set(wardKey, wardRow);

    return {
      requestId: req.id,
      externalReference: req.externalReference,
      serviceCategory: req.serviceCategory,
      serviceSubcategory: req.serviceSubcategory,
      resolvedCategoryCode: category?.code ?? null,
      resolvedDomain: category?.domain ?? null,
      priority: req.priority,
      normalisedStatus: req.normalisedStatus,
      department: req.department,
      expectedDepartment: routing.expectedDepartment,
      expectedOrgUnitId: routing.expectedOrgUnitId,
      routingConfigCode: routing.routingConfigCode,
      ward: req.ward,
      region: req.region,
      appliedStandardCode: standard?.standardCode ?? null,
      appliedStandardIsDemonstration: standard?.isDemonstrationTarget ?? false,
      resolutionTargetMinutes: standard?.resolutionTargetMinutes ?? null,
      elapsedMinutes,
      hoursSinceLastEvent,
      ageingBucket,
      isOpenBacklog,
      isSynthetic: req.isSynthetic,
      indicators: entry.indicators,
    };
  });

  const ageingBuckets: BacklogAgeingBucketCount[] = (
    ['lt_24h', 'h24_to_72h', 'd3_to_7d', 'd7_to_30d', 'gt_30d'] as const
  ).map((bucket) => ({
    bucket,
    label: BUCKET_LABELS[bucket],
    count: ageingCounts.get(bucket) ?? 0,
  }));

  const departmentSummaries = [...deptMap.values()].sort(
    (a, b) => b.totalRequests - a.totalRequests || a.department.localeCompare(b.department),
  );
  const wardSummaries = [...wardMap.values()].sort(
    (a, b) => b.totalRequests - a.totalRequests || a.ward.localeCompare(b.ward),
  );

  return {
    asOf: input.asOfIso,
    totalRequestsEvaluated: items.length,
    openBacklogCount,
    resolvedCount,
    requestsWithIndicatorsCount,
    incorrectRoutingCount,
    potentialDuplicateCount,
    potentialDuplicateClusterCount: duplicateClusterIds.size,
    legitimateRepeatCount,
    staleRequestCount,
    overdueIncidentCount,
    reopenedIncidentCount,
    usesDemonstrationStandards,
    containsSyntheticData,
    ageingBuckets,
    departmentSummaries,
    wardSummaries,
    items,
  };
}
