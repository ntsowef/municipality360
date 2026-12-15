import Decimal from 'decimal.js';

import type { ReconciliationClassification, ReconciliationResultEntry } from './types.js';

export interface ReconciliationGroundTruthLabel {
  /** Source or destination external reference targeted by the anomaly label. */
  recordRef: string;
  /** Expected anomaly category (e.g. 'missing_work_order', 'duplicate_transaction', 'stale_work_order', 'status_mismatch'). */
  anomalyType: string;
  /** `true` for genuine operational anomalies; `false` for negative/false-positive controls (1:N WOs, repeat complaints). */
  isTrueAnomaly: boolean;
}

export interface AccuracyBenchmarkReport {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precisionPct: string;
  recallPct: string;
  f1Pct: string;
  falsePositiveRatePct: string;
  meets95Target: boolean;
}

const ANOMALY_CLASSIFICATIONS = new Set<ReconciliationClassification>([
  'unmatched',
  'potential_duplicate',
  'confirmed_duplicate',
  'status_mismatch',
  'stale_transaction',
  'amount_mismatch',
]);

/**
 * Evaluates Reconciliation Engine precision, recall, F1, and false-positive rate against
 * labelled ground-truth synthetic municipal datasets (Phase 3 §31, §32 — target >= 95%).
 */
export function evaluateReconciliationAccuracy(
  results: readonly ReconciliationResultEntry[],
  groundTruth: readonly ReconciliationGroundTruthLabel[],
  reconcilableAnomalyTypes: ReadonlySet<string> = new Set([
    'missing_work_order',
    'duplicate_transaction',
    'stale_work_order',
    'status_mismatch',
    'amount_mismatch',
    'legitimate_one_to_many_work_orders',
    'legitimate_repeat_complaint',
  ]),
): AccuracyBenchmarkReport {
  const trueAnomalyRefs = new Set<string>();
  const falsePositiveControlRefs = new Set<string>();

  for (const label of groundTruth) {
    if (!reconcilableAnomalyTypes.has(label.anomalyType)) continue;
    if (label.isTrueAnomaly) {
      trueAnomalyRefs.add(label.recordRef);
    } else {
      falsePositiveControlRefs.add(label.recordRef);
    }
  }

  let truePositives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  const detectedAnomalyRefs = new Set<string>();

  for (const r of results) {
    const flagged = ANOMALY_CLASSIFICATIONS.has(r.classification);
    const refs = new Set<string>([r.sourceRecordRef]);
    if (r.destinationRecordRef) refs.add(r.destinationRecordRef);
    for (const c of r.candidates) {
      refs.add(c.targetRecordRef);
    }

    const matchingTrueRef = [...refs].find((ref) => trueAnomalyRefs.has(ref));
    if (flagged) {
      if (matchingTrueRef) {
        if (!detectedAnomalyRefs.has(matchingTrueRef)) {
          truePositives += 1;
          detectedAnomalyRefs.add(matchingTrueRef);
        }
      } else {
        falsePositives += 1;
      }
    } else if ([...refs].some((ref) => falsePositiveControlRefs.has(ref)) || !matchingTrueRef) {
      trueNegatives += 1;
    }
  }

  const falseNegatives = Math.max(0, trueAnomalyRefs.size - detectedAnomalyRefs.size);

  const pct = (num: number, den: number): string =>
    den > 0 ? new Decimal(num).div(den).mul(100).toDecimalPlaces(2).toFixed(2) : '100.00';

  const precisionNum =
    truePositives + falsePositives > 0 ? truePositives / (truePositives + falsePositives) : 1;
  const recallNum = truePositives + falseNegatives > 0 ? truePositives / (truePositives + falseNegatives) : 1;
  const f1Num =
    precisionNum + recallNum > 0 ? (2 * precisionNum * recallNum) / (precisionNum + recallNum) : 0;

  return {
    truePositives,
    falsePositives,
    falseNegatives,
    trueNegatives,
    precisionPct: pct(truePositives, truePositives + falsePositives),
    recallPct: pct(truePositives, truePositives + falseNegatives),
    f1Pct: new Decimal(f1Num).mul(100).toDecimalPlaces(2).toFixed(2),
    falsePositiveRatePct: pct(falsePositives, falsePositives + trueNegatives),
    meets95Target: precisionNum >= 0.95 && recallNum >= 0.95,
  };
}
