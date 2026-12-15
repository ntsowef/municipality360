import Decimal from 'decimal.js';

import type {
  AggregateGroupComparison,
  MatchingRuleConfig,
  ReconciliationClassification,
  ReconciliationEngineInput,
  ReconciliationEngineOutput,
  ReconciliationEvidenceEntry,
  ReconciliationMatchCandidateEntry,
  ReconciliationRecord,
  ReconciliationResultEntry,
} from './types.js';

const EARTH_RADIUS_M = 6_371_000;
const SPATIAL_BUCKET_DEG = 0.005; // ~550m grid bucket for O(1) neighbour lookup

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

function normKey(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

function readRecordField(rec: ReconciliationRecord, field: string): string {
  switch (field) {
    case 'externalReference':
      return normKey(rec.externalReference);
    case 'status':
      return normKey(rec.status);
    case 'category':
    case 'serviceCategory':
    case 'workCategory':
      return normKey(rec.category);
    case 'department':
    case 'responsibleDepartment':
      return normKey(rec.department);
    case 'ward':
      return normKey(rec.ward);
    case 'assignedTeamRef':
      return normKey(rec.assignedTeamRef);
    case 'assetRef':
      return normKey(rec.assetRef);
    default: {
      const attr = rec.attributes?.[field];
      return attr === null || attr === undefined ? '' : normKey(String(attr));
    }
  }
}

function buildCompositeKey(rec: ReconciliationRecord, fields: readonly string[]): string {
  const parts = fields.map((f) => readRecordField(rec, f));
  if (parts.some((p) => p.length === 0)) return '';
  return parts.join('|');
}

function extractJoinKeys(
  rec: ReconciliationRecord,
  keyField: string,
  isComposite: boolean,
  compositeFields: readonly string[],
): string[] {
  if (isComposite && compositeFields.length > 0) {
    const ck = buildCompositeKey(rec, compositeFields);
    return ck ? [ck] : [];
  }
  if (keyField === 'relatedServiceRequestRefs' || keyField === 'relatedReferences') {
    const refs = (rec.relatedReferences ?? []).map(normKey).filter((k) => k.length > 0);
    if (refs.length > 0) return refs;
  }
  const single = readRecordField(rec, keyField);
  return single ? [single] : [];
}

function spatialCellKey(lat: number, lon: number): string {
  return `${Math.floor(lat / SPATIAL_BUCKET_DEG)}:${Math.floor(lon / SPATIAL_BUCKET_DEG)}`;
}

function neighbourCellKeys(lat: number, lon: number): string[] {
  const baseLat = Math.floor(lat / SPATIAL_BUCKET_DEG);
  const baseLon = Math.floor(lon / SPATIAL_BUCKET_DEG);
  const keys: string[] = [];
  for (let dLat = -1; dLat <= 1; dLat += 1) {
    for (let dLon = -1; dLon <= 1; dLon += 1) {
      keys.push(`${baseLat + dLat}:${baseLon + dLon}`);
    }
  }
  return keys;
}

function isStatusCompatible(
  srcStatus: string,
  dstStatus: string,
  map: Readonly<Record<string, readonly string[]>>,
): boolean {
  const s = srcStatus.trim().toLowerCase();
  const d = dstStatus.trim().toLowerCase();
  if (s === d) return true;
  const allowed = map[s];
  if (!allowed) return true; // unmapped custom status does not force false mismatch
  return allowed.includes(d);
}

function computeAggregates(
  src: readonly ReconciliationRecord[],
  dst: readonly ReconciliationRecord[],
  cfg: MatchingRuleConfig,
): AggregateGroupComparison[] {
  if (cfg.aggregateGroupByFields.length === 0) return [];
  const groups = new Map<
    string,
    { srcCount: number; dstCount: number; srcAmt: Decimal; dstAmt: Decimal; hasAmt: boolean }
  >();

  const keyFor = (r: ReconciliationRecord): string =>
    cfg.aggregateGroupByFields.map((f) => readRecordField(r, f) || 'UNSPECIFIED').join('|');

  const ensure = (k: string) => {
    let g = groups.get(k);
    if (!g) {
      g = { srcCount: 0, dstCount: 0, srcAmt: new Decimal(0), dstAmt: new Decimal(0), hasAmt: false };
      groups.set(k, g);
    }
    return g;
  };

  for (const r of src) {
    const g = ensure(keyFor(r));
    g.srcCount += 1;
    if (r.amount !== null && r.amount !== undefined && r.amount.trim() !== '') {
      g.srcAmt = g.srcAmt.plus(new Decimal(r.amount));
      g.hasAmt = true;
    }
  }
  for (const r of dst) {
    const g = ensure(keyFor(r));
    g.dstCount += 1;
    if (r.amount !== null && r.amount !== undefined && r.amount.trim() !== '') {
      g.dstAmt = g.dstAmt.plus(new Decimal(r.amount));
      g.hasAmt = true;
    }
  }

  const comparisons: AggregateGroupComparison[] = [];
  for (const [groupKey, g] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const countVariance = g.dstCount - g.srcCount;
    const pctDiff = g.srcCount > 0 ? (Math.abs(countVariance) / g.srcCount) * 100 : g.dstCount > 0 ? 100 : 0;
    const amtVar = g.hasAmt ? g.dstAmt.minus(g.srcAmt) : null;
    comparisons.push({
      groupKey,
      sourceCount: g.srcCount,
      destinationCount: g.dstCount,
      countVariance,
      sourceAmountTotal: g.hasAmt ? g.srcAmt.toFixed(2) : null,
      destinationAmountTotal: g.hasAmt ? g.dstAmt.toFixed(2) : null,
      amountVariance: amtVar ? amtVar.toFixed(2) : null,
      withinTolerance: pctDiff <= cfg.aggregateTolerancePct,
    });
  }
  return comparisons;
}

/**
 * Pure, deterministic, O(N + M) Enterprise Reconciliation Engine (Phase 3 Sprint 3).
 *
 * Enforces all Phase 3 §15 guarantees:
 * - Synchronisation grace window (`pending_synchronisation`) & destination completeness guard (`insufficient_data`).
 * - Legitimate 1:N multi-trade work orders vs redundant duplicate work orders (`potential_duplicate`).
 * - Status comparison, stale transaction detection, exact `Decimal` amount variance, and aggregate rollups.
 * - Non-destructive fuzzy geographic/temporal & repeat-complaint `MatchCandidate` generation (never auto-merged).
 */
export function executeReconciliation(input: ReconciliationEngineInput): ReconciliationEngineOutput {
  const startedAt = performance.now();
  const cfg = input.ruleConfig;
  const evalMs = (input.evaluationTime ?? new Date()).getTime();
  const isComposite = cfg.primaryStrategy === 'composite_key';
  const staleStatuses = new Set(cfg.staleApplicableStatuses.map((s) => s.toLowerCase()));
  const amountToleranceDec = cfg.amountTolerance !== null ? new Decimal(cfg.amountTolerance) : null;

  // 1. Index destination records by join key(s) in O(M)
  const dstByKey = new Map<string, ReconciliationRecord[]>();
  const dstSpatialGrid = new Map<string, ReconciliationRecord[]>();
  const dstById = new Map<string, ReconciliationRecord>();

  for (const d of input.destinationRecords) {
    dstById.set(d.id, d);
    const keys = extractJoinKeys(d, cfg.destinationKeyField, isComposite, cfg.compositeKeyFields);
    for (const k of keys) {
      const bucket = dstByKey.get(k);
      if (bucket) bucket.push(d);
      else dstByKey.set(k, [d]);
    }
    if (
      d.latitude !== null &&
      d.latitude !== undefined &&
      d.longitude !== null &&
      d.longitude !== undefined
    ) {
      const cell = spatialCellKey(d.latitude, d.longitude);
      const bucket = dstSpatialGrid.get(cell);
      if (bucket) bucket.push(d);
      else dstSpatialGrid.set(cell, [d]);
    }
  }

  // 2. Index source records in spatial grid to detect legitimate repeat citizen complaints
  const srcSpatialGrid = new Map<string, ReconciliationRecord[]>();
  const matchedSrcKeys = new Set<string>();
  for (const s of input.sourceRecords) {
    const keys = extractJoinKeys(s, cfg.sourceKeyField, isComposite, cfg.compositeKeyFields);
    if (keys.some((k) => (dstByKey.get(k)?.length ?? 0) > 0)) {
      matchedSrcKeys.add(s.id);
    }
    if (
      cfg.detectRepeatComplaints &&
      s.latitude !== null &&
      s.latitude !== undefined &&
      s.longitude !== null &&
      s.longitude !== undefined
    ) {
      const cell = spatialCellKey(s.latitude, s.longitude);
      const bucket = srcSpatialGrid.get(cell);
      if (bucket) bucket.push(s);
      else srcSpatialGrid.set(cell, [s]);
    }
  }

  const results: ReconciliationResultEntry[] = [];
  const allCandidates: ReconciliationMatchCandidateEntry[] = [];

  const counts = {
    matchedCount: 0,
    partiallyMatchedCount: 0,
    unmatchedCount: 0,
    pendingSyncCount: 0,
    potentialDuplicateCount: 0,
    confirmedDuplicateCount: 0,
    statusMismatchCount: 0,
    staleCount: 0,
    amountMismatchCount: 0,
    insufficientDataCount: 0,
    manualReviewCount: 0,
  };

  const bump = (c: ReconciliationClassification): void => {
    switch (c) {
      case 'matched':
        counts.matchedCount += 1;
        break;
      case 'partially_matched':
        counts.partiallyMatchedCount += 1;
        break;
      case 'unmatched':
        counts.unmatchedCount += 1;
        break;
      case 'pending_synchronisation':
        counts.pendingSyncCount += 1;
        break;
      case 'potential_duplicate':
        counts.potentialDuplicateCount += 1;
        break;
      case 'confirmed_duplicate':
        counts.confirmedDuplicateCount += 1;
        break;
      case 'status_mismatch':
        counts.statusMismatchCount += 1;
        break;
      case 'stale_transaction':
        counts.staleCount += 1;
        break;
      case 'amount_mismatch':
        counts.amountMismatchCount += 1;
        break;
      case 'insufficient_data':
        counts.insufficientDataCount += 1;
        break;
      case 'manual_review_required':
        counts.manualReviewCount += 1;
        break;
    }
  };

  // 3. Reconcile every source record
  for (const src of input.sourceRecords) {
    const keys = extractJoinKeys(src, cfg.sourceKeyField, isComposite, cfg.compositeKeyFields);
    const evidence: ReconciliationEvidenceEntry[] = [];
    const candidates: ReconciliationMatchCandidateEntry[] = [];

    if (keys.length === 0) {
      const res: ReconciliationResultEntry = {
        sourceEntityType: src.entityType,
        sourceEntityId: src.id,
        sourceRecordRef: src.externalReference,
        destinationEntityType: null,
        destinationEntityId: null,
        destinationRecordRef: null,
        relatedDestinationIds: [],
        classification: 'insufficient_data',
        confidenceScore: null,
        discrepancySummary: `Source record missing required join key field(s).`,
        evidence: [
          {
            evidenceType: 'missing_join_key',
            summary: 'Required matching key was empty or null.',
            payload: { sourceKeyField: cfg.sourceKeyField, compositeKeyFields: cfg.compositeKeyFields },
          },
        ],
        candidates: [],
      };
      bump(res.classification);
      results.push(res);
      continue;
    }

    // Collect deduplicated destination matches across all source keys
    const matchMap = new Map<string, ReconciliationRecord>();
    for (const k of keys) {
      for (const d of dstByKey.get(k) ?? []) {
        matchMap.set(d.id, d);
      }
    }
    const matchedDestinations = [...matchMap.values()];

    // CASE A: No exact/composite destination match found
    if (matchedDestinations.length === 0) {
      // Check legitimate repeat complaint first (secondary citizen report near an already-matched incident)
      let linkedPrimaryIncident: {
        primary: ReconciliationRecord;
        distanceM: number;
        deltaMin: number;
      } | null = null;
      if (
        cfg.detectRepeatComplaints &&
        src.latitude !== null &&
        src.latitude !== undefined &&
        src.longitude !== null &&
        src.longitude !== undefined
      ) {
        const srcMs = src.occurredAt.getTime();
        for (const cell of neighbourCellKeys(src.latitude, src.longitude)) {
          for (const peer of srcSpatialGrid.get(cell) ?? []) {
            if (peer.id === src.id || !matchedSrcKeys.has(peer.id)) continue;
            if (
              peer.latitude === null ||
              peer.latitude === undefined ||
              peer.longitude === null ||
              peer.longitude === undefined
            ) {
              continue;
            }
            if (normKey(peer.category) !== normKey(src.category)) continue;
            const deltaMin = Math.abs(srcMs - peer.occurredAt.getTime()) / 60_000;
            if (deltaMin > cfg.repeatComplaintWindowMinutes) continue;
            // Prefer strictly earlier or equal primary ticket so repeat complaints link to the original
            if (peer.occurredAt.getTime() > srcMs) continue;
            const distM = haversineMeters(src.latitude, src.longitude, peer.latitude, peer.longitude);
            if (distM <= cfg.repeatComplaintRadiusMeters) {
              if (!linkedPrimaryIncident || distM < linkedPrimaryIncident.distanceM) {
                linkedPrimaryIncident = { primary: peer, distanceM: distM, deltaMin };
              }
            }
          }
        }
      }

      if (linkedPrimaryIncident) {
        const conf = Math.max(
          0.6,
          1 - linkedPrimaryIncident.distanceM / Math.max(cfg.repeatComplaintRadiusMeters * 2, 1),
        );
        const cand: ReconciliationMatchCandidateEntry = {
          candidateType: 'repeat_complaint',
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          targetEntityId: linkedPrimaryIncident.primary.id,
          targetRecordRef: linkedPrimaryIncident.primary.externalReference,
          confidenceScore: conf.toFixed(4),
          matchReasons: {
            reason: 'Secondary citizen complaint within spatial and temporal incident radius',
            distanceMeters: Number(linkedPrimaryIncident.distanceM.toFixed(2)),
            timeDeltaMinutes: Number(linkedPrimaryIncident.deltaMin.toFixed(1)),
            category: src.category ?? null,
          },
        };
        candidates.push(cand);
        allCandidates.push(cand);
        evidence.push({
          evidenceType: 'repeat_complaint_candidate',
          summary: `Candidate repeat complaint linked to primary incident ${linkedPrimaryIncident.primary.externalReference} (${linkedPrimaryIncident.distanceM.toFixed(1)} m, ${linkedPrimaryIncident.deltaMin.toFixed(0)} min). Not auto-merged.`,
          payload: cand.matchReasons,
        });
        const res: ReconciliationResultEntry = {
          sourceEntityType: src.entityType,
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          destinationEntityType: null,
          destinationEntityId: null,
          destinationRecordRef: null,
          relatedDestinationIds: [],
          classification: 'partially_matched',
          confidenceScore: cand.confidenceScore,
          discrepancySummary: `Repeat complaint candidate for primary incident ${linkedPrimaryIncident.primary.externalReference} (review required, never auto-merged).`,
          evidence,
          candidates,
        };
        bump(res.classification);
        results.push(res);
        continue;
      }

      // Completeness gate (§15): never declare missing if destination sync is incomplete
      if (cfg.requireDestinationCompleteness && !input.destinationSyncComplete) {
        evidence.push({
          evidenceType: 'destination_sync_incomplete',
          summary: 'Destination synchronisation has not completed for this window; missing check deferred.',
          payload: { destinationSyncComplete: false },
        });
        const res: ReconciliationResultEntry = {
          sourceEntityType: src.entityType,
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          destinationEntityType: null,
          destinationEntityId: null,
          destinationRecordRef: null,
          relatedDestinationIds: [],
          classification: 'insufficient_data',
          confidenceScore: null,
          discrepancySummary: 'Destination synchronisation incomplete; cannot confirm unmatched transaction.',
          evidence,
          candidates: [],
        };
        bump(res.classification);
        results.push(res);
        continue;
      }

      // Grace period gate (§15): never declare missing before grace period elapses
      const elapsedMinutes = (evalMs - src.occurredAt.getTime()) / 60_000;
      if (elapsedMinutes < cfg.syncGracePeriodMinutes) {
        evidence.push({
          evidenceType: 'within_grace_window',
          summary: `Record age (${Math.max(0, Math.round(elapsedMinutes))} min) is inside ${cfg.syncGracePeriodMinutes} min synchronisation grace window.`,
          payload: {
            elapsedMinutes: Math.max(0, Math.round(elapsedMinutes)),
            gracePeriodMinutes: cfg.syncGracePeriodMinutes,
          },
        });
        const res: ReconciliationResultEntry = {
          sourceEntityType: src.entityType,
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          destinationEntityType: null,
          destinationEntityId: null,
          destinationRecordRef: null,
          relatedDestinationIds: [],
          classification: 'pending_synchronisation',
          confidenceScore: null,
          discrepancySummary: `Within ${cfg.syncGracePeriodMinutes} min sync grace window.`,
          evidence,
          candidates: [],
        };
        bump(res.classification);
        results.push(res);
        continue;
      }

      // Optional fuzzy geographic / temporal candidate discovery (NEVER auto-merged!)
      if (
        cfg.enableFuzzyCandidates &&
        src.latitude !== null &&
        src.latitude !== undefined &&
        src.longitude !== null &&
        src.longitude !== undefined
      ) {
        const srcMs = src.occurredAt.getTime();
        for (const cell of neighbourCellKeys(src.latitude, src.longitude)) {
          for (const d of dstSpatialGrid.get(cell) ?? []) {
            if (
              d.latitude === null ||
              d.latitude === undefined ||
              d.longitude === null ||
              d.longitude === undefined
            ) {
              continue;
            }
            const distM = haversineMeters(src.latitude, src.longitude, d.latitude, d.longitude);
            if (distM > cfg.geoRadiusMeters) continue;
            const deltaMin = Math.abs(srcMs - d.occurredAt.getTime()) / 60_000;
            if (deltaMin > cfg.timestampWindowMinutes) continue;

            const geoScore = 1 - distM / cfg.geoRadiusMeters;
            const timeScore = 1 - deltaMin / cfg.timestampWindowMinutes;
            const deptBonus =
              normKey(src.department) && normKey(src.department) === normKey(d.department) ? 0.15 : 0;
            const conf = Math.min(0.94, Math.max(0, geoScore * 0.55 + timeScore * 0.3 + deptBonus));

            if (conf >= cfg.minFuzzyConfidence) {
              const cand: ReconciliationMatchCandidateEntry = {
                candidateType: 'fuzzy_match',
                sourceEntityId: src.id,
                sourceRecordRef: src.externalReference,
                targetEntityId: d.id,
                targetRecordRef: d.externalReference,
                confidenceScore: conf.toFixed(4),
                matchReasons: {
                  distanceMeters: Number(distM.toFixed(2)),
                  timeDeltaMinutes: Number(deltaMin.toFixed(1)),
                  departmentMatched: deptBonus > 0,
                },
              };
              candidates.push(cand);
              allCandidates.push(cand);
            }
          }
        }
      }

      if (candidates.length > 0) {
        evidence.push({
          evidenceType: 'fuzzy_candidates_found',
          summary: `${candidates.length} fuzzy match candidate(s) found for authorised review (not auto-merged).`,
          payload: { candidateRefs: candidates.map((c) => c.targetRecordRef) },
        });
        const best = candidates.reduce((a, b) =>
          Number(b.confidenceScore) > Number(a.confidenceScore) ? b : a,
        );
        const res: ReconciliationResultEntry = {
          sourceEntityType: src.entityType,
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          destinationEntityType: null,
          destinationEntityId: null,
          destinationRecordRef: null,
          relatedDestinationIds: [],
          classification: 'manual_review_required',
          confidenceScore: best.confidenceScore,
          discrepancySummary: `No exact match; ${candidates.length} fuzzy candidate(s) queued for review.`,
          evidence,
          candidates,
        };
        bump(res.classification);
        results.push(res);
        continue;
      }

      // Confirmed unmatched after grace period + complete sync
      evidence.push({
        evidenceType: 'missing_destination_record',
        summary: `No destination record found for key(s) [${keys.join(', ')}] after ${Math.round(elapsedMinutes)} min (grace=${cfg.syncGracePeriodMinutes} min).`,
        payload: {
          keys,
          elapsedMinutes: Math.round(elapsedMinutes),
          gracePeriodMinutes: cfg.syncGracePeriodMinutes,
        },
      });
      const res: ReconciliationResultEntry = {
        sourceEntityType: src.entityType,
        sourceEntityId: src.id,
        sourceRecordRef: src.externalReference,
        destinationEntityType: null,
        destinationEntityId: null,
        destinationRecordRef: null,
        relatedDestinationIds: [],
        classification: 'unmatched',
        confidenceScore: null,
        discrepancySummary: `Missing destination transaction for ${src.externalReference} after sync grace window.`,
        evidence,
        candidates: [],
      };
      bump(res.classification);
      results.push(res);
      continue;
    }

    // CASE B: One or more destination records matched via exact/composite key
    const primaryDst = matchedDestinations[0];
    if (!primaryDst) continue;

    // 1. Check duplicate destination records vs legitimate 1:N multi-trade work orders
    const duplicateDestinations: ReconciliationRecord[] = [];
    if (matchedDestinations.length > 1) {
      if (cfg.cardinality === 'one_to_one' || cfg.cardinality === 'many_to_one') {
        duplicateDestinations.push(...matchedDestinations.slice(1));
      } else {
        // one_to_many / many_to_many: group by discriminator tuple (e.g. workCategory)
        const seenDisc = new Map<string, ReconciliationRecord>();
        for (const d of matchedDestinations) {
          const disc = cfg.duplicateDiscriminatorFields.map((f) => readRecordField(d, f)).join('|');
          if (seenDisc.has(disc)) {
            duplicateDestinations.push(d);
          } else {
            seenDisc.set(disc, d);
          }
        }
      }
    }

    if (duplicateDestinations.length > 0) {
      for (const dup of duplicateDestinations) {
        const cand: ReconciliationMatchCandidateEntry = {
          candidateType: 'potential_duplicate',
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          targetEntityId: dup.id,
          targetRecordRef: dup.externalReference,
          confidenceScore: '0.9500',
          matchReasons: {
            primaryDestinationRef: primaryDst.externalReference,
            duplicateDestinationRef: dup.externalReference,
            cardinality: cfg.cardinality,
            discriminatorFields: cfg.duplicateDiscriminatorFields,
            matchedCategory: dup.category ?? null,
          },
        };
        candidates.push(cand);
        allCandidates.push(cand);
      }

      evidence.push({
        evidenceType: 'potential_duplicate_destination',
        summary: `${duplicateDestinations.length} duplicate destination record(s) detected for ${src.externalReference}: ${duplicateDestinations.map((d) => d.externalReference).join(', ')}.`,
        payload: {
          primaryDestinationRef: primaryDst.externalReference,
          duplicateRefs: duplicateDestinations.map((d) => d.externalReference),
        },
      });
      const res: ReconciliationResultEntry = {
        sourceEntityType: src.entityType,
        sourceEntityId: src.id,
        sourceRecordRef: src.externalReference,
        destinationEntityType: primaryDst.entityType,
        destinationEntityId: primaryDst.id,
        destinationRecordRef: primaryDst.externalReference,
        relatedDestinationIds: matchedDestinations.map((d) => d.id),
        classification: 'potential_duplicate',
        confidenceScore: '0.9500',
        discrepancySummary: `Potential duplicate destination record(s): ${duplicateDestinations.map((d) => d.externalReference).join(', ')}.`,
        evidence,
        candidates,
      };
      bump(res.classification);
      results.push(res);
      continue;
    }

    // 2. Check exact Decimal amount variance if configured
    if (amountToleranceDec !== null && src.amount !== null && src.amount !== undefined) {
      const dstAmounts = matchedDestinations
        .map((d) => d.amount)
        .filter((a): a is string => a !== null && a !== undefined && a.trim() !== '');
      if (dstAmounts.length > 0) {
        const srcAmt = new Decimal(src.amount);
        let dstSum = new Decimal(0);
        for (const a of dstAmounts) dstSum = dstSum.plus(new Decimal(a));
        const variance = dstSum.minus(srcAmt).abs();
        if (variance.gt(amountToleranceDec)) {
          evidence.push({
            evidenceType: 'amount_variance',
            summary: `Amount mismatch: source=${srcAmt.toFixed(2)} vs destination=${dstSum.toFixed(2)} (variance=${variance.toFixed(2)} > tolerance=${amountToleranceDec.toFixed(2)}).`,
            payload: {
              sourceAmount: srcAmt.toFixed(2),
              destinationAmount: dstSum.toFixed(2),
              variance: variance.toFixed(2),
              tolerance: amountToleranceDec.toFixed(2),
            },
          });
          const res: ReconciliationResultEntry = {
            sourceEntityType: src.entityType,
            sourceEntityId: src.id,
            sourceRecordRef: src.externalReference,
            destinationEntityType: primaryDst.entityType,
            destinationEntityId: primaryDst.id,
            destinationRecordRef: primaryDst.externalReference,
            relatedDestinationIds: matchedDestinations.map((d) => d.id),
            classification: 'amount_mismatch',
            confidenceScore: '1.0000',
            discrepancySummary: `Amount variance R${variance.toFixed(2)} exceeds tolerance R${amountToleranceDec.toFixed(2)}.`,
            evidence,
            candidates: [],
          };
          bump(res.classification);
          results.push(res);
          continue;
        }
      }
    }

    // 3. Check status consistency across linked records
    if (cfg.checkStatusConsistency) {
      const conflictingDsts = matchedDestinations.filter(
        (d) => !isStatusCompatible(src.status, d.status, cfg.statusEquivalenceMap),
      );
      if (conflictingDsts.length > 0) {
        const firstConflict = conflictingDsts[0] ?? primaryDst;
        evidence.push({
          evidenceType: 'status_conflict',
          summary: `Status mismatch: source=${src.status} vs destination=${firstConflict.status} (${firstConflict.externalReference}).`,
          payload: {
            sourceStatus: src.status,
            destinationStatus: firstConflict.status,
            conflictingDestinationRefs: conflictingDsts.map((d) => d.externalReference),
          },
        });
        const res: ReconciliationResultEntry = {
          sourceEntityType: src.entityType,
          sourceEntityId: src.id,
          sourceRecordRef: src.externalReference,
          destinationEntityType: firstConflict.entityType,
          destinationEntityId: firstConflict.id,
          destinationRecordRef: firstConflict.externalReference,
          relatedDestinationIds: matchedDestinations.map((d) => d.id),
          classification: 'status_mismatch',
          confidenceScore: '1.0000',
          discrepancySummary: `Conflicting statuses: source "${src.status}" vs destination "${firstConflict.status}".`,
          evidence,
          candidates: [],
        };
        bump(res.classification);
        results.push(res);
        continue;
      }
    }

    // 4. Check stale open/in-progress transactions
    const staleDst = matchedDestinations.find((d) => {
      if (!staleStatuses.has(d.status.toLowerCase())) return false;
      const lastTouchMs = (d.updatedAt ?? d.occurredAt).getTime();
      const ageHours = (evalMs - lastTouchMs) / 3_600_000;
      return ageHours > cfg.staleThresholdHours;
    });

    if (staleDst) {
      const ageHours = Math.round(
        (evalMs - (staleDst.updatedAt ?? staleDst.occurredAt).getTime()) / 3_600_000,
      );
      evidence.push({
        evidenceType: 'stale_transaction',
        summary: `Destination record ${staleDst.externalReference} has remained "${staleDst.status}" for ${ageHours}h (threshold ${cfg.staleThresholdHours}h).`,
        payload: {
          destinationRef: staleDst.externalReference,
          status: staleDst.status,
          ageHours,
          staleThresholdHours: cfg.staleThresholdHours,
        },
      });
      const res: ReconciliationResultEntry = {
        sourceEntityType: src.entityType,
        sourceEntityId: src.id,
        sourceRecordRef: src.externalReference,
        destinationEntityType: staleDst.entityType,
        destinationEntityId: staleDst.id,
        destinationRecordRef: staleDst.externalReference,
        relatedDestinationIds: matchedDestinations.map((d) => d.id),
        classification: 'stale_transaction',
        confidenceScore: '1.0000',
        discrepancySummary: `Stale destination transaction (${ageHours}h without update).`,
        evidence,
        candidates: [],
      };
      bump(res.classification);
      results.push(res);
      continue;
    }

    // 5. Verified Match (1:1 or legitimate 1:N)
    evidence.push({
      evidenceType: matchedDestinations.length > 1 ? 'legitimate_one_to_many_match' : 'exact_match',
      summary:
        matchedDestinations.length > 1
          ? `Matched 1:${matchedDestinations.length} legitimate multi-record link (${matchedDestinations.map((d) => d.externalReference).join(', ')}).`
          : `Exact verified match with ${primaryDst.externalReference}.`,
      payload: {
        strategy: cfg.primaryStrategy,
        cardinality: cfg.cardinality,
        matchedRefs: matchedDestinations.map((d) => d.externalReference),
      },
    });
    const res: ReconciliationResultEntry = {
      sourceEntityType: src.entityType,
      sourceEntityId: src.id,
      sourceRecordRef: src.externalReference,
      destinationEntityType: primaryDst.entityType,
      destinationEntityId: primaryDst.id,
      destinationRecordRef: primaryDst.externalReference,
      relatedDestinationIds: matchedDestinations.map((d) => d.id),
      classification: 'matched',
      confidenceScore: '1.0000',
      discrepancySummary: null,
      evidence,
      candidates: [],
    };
    bump(res.classification);
    results.push(res);
  }

  const aggregates = computeAggregates(input.sourceRecords, input.destinationRecords, cfg);
  const totalSrc = input.sourceRecords.length;
  const matchRatePct =
    totalSrc > 0
      ? new Decimal(counts.matchedCount + counts.partiallyMatchedCount)
          .div(totalSrc)
          .mul(100)
          .toDecimalPlaces(2)
          .toFixed(2)
      : '100.00';

  return {
    results,
    candidates: allCandidates,
    aggregates,
    summary: {
      totalSourceRecords: totalSrc,
      totalDestinationRecords: input.destinationRecords.length,
      ...counts,
      candidateCount: allCandidates.length,
      matchRatePct,
    },
    durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
  };
}
