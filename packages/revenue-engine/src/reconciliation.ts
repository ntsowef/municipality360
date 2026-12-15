import Decimal from 'decimal.js';

import {
  calculateTariffCharge,
  resolveEffectiveTariffVersion,
  type TariffVersionDescriptor,
} from './tariff-engine.js';
import {
  computeRevenueFindingFingerprint,
  type BillingChargeType,
  type ConsumptionBasis,
  type MeterReadingType,
  type PaymentAllocationStatus,
  type PaymentChannel,
} from './transaction-types.js';
import type { CustomerAccountStatus, MeterKind, MeterStatus, UtilityServiceType } from './types.js';

export const REVENUE_DISCREPANCY_CATEGORIES = [
  'missing_meter_reading',
  'prolonged_estimated_reading',
  'unbilled_consumption',
  'duplicate_billing',
  'incorrect_tariff_charge',
  'unallocated_payment',
  'missing_vending_record',
  'unreconciled_account_balance',
] as const;
export type RevenueDiscrepancyCategory = (typeof REVENUE_DISCREPANCY_CATEGORIES)[number];

export type RevenueDiscrepancySeverity = 'low' | 'medium' | 'high' | 'critical';

export interface ReconciliationAccountSnapshot {
  id: string;
  accountNumber: string;
  status: CustomerAccountStatus;
  isIndigentFlagged: boolean;
}

export interface ReconciliationMeterSnapshot {
  id: string;
  meterNumber: string;
  serviceType: UtilityServiceType;
  meterKind: MeterKind;
  status: MeterStatus;
  customerAccountId: string | null;
  accountNumber: string | null;
  tariffCode: string | null;
  unitOfMeasure: string;
}

export interface ReconciliationReadingSnapshot {
  id: string;
  meterId: string;
  meterNumber: string;
  readingDate: string;
  readingType: MeterReadingType;
  consumptionUnits: string | null;
  isEstimated: boolean;
  consecutiveEstimatedCount: number;
}

export interface ReconciliationConsumptionSnapshot {
  id: string;
  meterId: string;
  meterNumber: string;
  customerAccountId: string | null;
  accountNumber: string | null;
  consumptionUnits: string;
  unitOfMeasure: string;
  basis: ConsumptionBasis;
  readingEndDate: string;
}

export interface ReconciliationBillingSnapshot {
  id: string;
  billingRef: string;
  customerAccountId: string;
  accountNumber: string;
  meterId: string | null;
  meterNumber: string | null;
  tariffCode: string | null;
  serviceType: UtilityServiceType;
  chargeType: BillingChargeType;
  billedUnits: string | null;
  billedAmountExclVatZar: string;
  vatAmountZar: string;
  billedAmountInclVatZar: string;
  billingDate: string;
  isReversed: boolean;
}

export interface ReconciliationPaymentSnapshot {
  id: string;
  paymentRef: string;
  customerAccountId: string | null;
  accountNumber: string | null;
  paymentDate: string;
  amountZar: string;
  unallocatedAmountZar: string;
  channel: PaymentChannel;
  allocationStatus: PaymentAllocationStatus;
  allocatedSumZar: string;
}

export interface ReconciliationVendingSnapshot {
  id: string;
  tokenRef: string;
  meterId: string;
  meterNumber: string;
  customerAccountId: string | null;
  unitsVended: string;
  amountPaidZar: string;
  freeBasicUnits: string;
  vendedAt: string;
}

export interface RevenueReconciliationInput {
  municipalityId: string;
  periodCode: string;
  periodEndDate: string;
  accounts: readonly ReconciliationAccountSnapshot[];
  meters: readonly ReconciliationMeterSnapshot[];
  tariffVersionsByCode: ReadonlyMap<string, readonly TariffVersionDescriptor[]>;
  readings: readonly ReconciliationReadingSnapshot[];
  consumptions: readonly ReconciliationConsumptionSnapshot[];
  billingRecords: readonly ReconciliationBillingSnapshot[];
  payments: readonly ReconciliationPaymentSnapshot[];
  vendingTransactions: readonly ReconciliationVendingSnapshot[];
}

export interface RevenueReconciliationOptions {
  /** Minimum consecutive estimated readings before flagging (default: 3). */
  prolongedEstimateThreshold?: number;
  /** ZAR absolute tolerance before flagging a tariff-vs-billed variance (default: '1.00'). */
  tariffVarianceToleranceZar?: string;
}

export interface RevenueDiscrepancyFinding {
  findingFingerprint: string;
  category: RevenueDiscrepancyCategory;
  severity: RevenueDiscrepancySeverity;
  primaryEntityType: 'meter' | 'customer_account' | 'billing_record' | 'payment' | 'consumption_record';
  primaryEntityRef: string;
  accountNumber: string | null;
  meterNumber: string | null;
  billingRef: string | null;
  tariffCode: string | null;
  expectedAmountInclVatZar: string | null;
  actualAmountInclVatZar: string | null;
  /** Estimated discrepancy indicator — strictly NOT confirmed recovery (AGENTS.md C5). */
  estimatedVarianceZar: string | null;
  summary: string;
  evidenceJson: Record<string, unknown>;
  /** Always true: read-only indicator for municipal review, never automated adverse action (AGENTS.md C4). */
  indicatorOnly: true;
}

export interface RevenueReconciliationControlTotals {
  periodCode: string;
  accountsEvaluated: number;
  metersEvaluated: number;
  readingsEvaluated: number;
  consumptionsEvaluated: number;
  billingRecordsEvaluated: number;
  paymentsEvaluated: number;
  vendingTransactionsEvaluated: number;
  totalBilledExclVatZar: string;
  totalBilledVatZar: string;
  totalBilledInclVatZar: string;
  totalExpectedTariffInclVatZar: string;
  totalPaymentsZar: string;
  totalAllocatedPaymentsZar: string;
  totalUnallocatedPaymentsZar: string;
  totalVendingAmountZar: string;
  totalVendingUnits: string;
  totalEstimatedVarianceZar: string;
}

export interface RevenueReconciliationReport {
  periodCode: string;
  totals: RevenueReconciliationControlTotals;
  findingCountsByCategory: Record<RevenueDiscrepancyCategory, number>;
  findings: RevenueDiscrepancyFinding[];
}

const ZERO = new Decimal(0);
const CENT_TOLERANCE = new Decimal('0.01');

function absDecimal(d: Decimal): Decimal {
  return d.isNegative() ? d.negated() : d;
}

/**
 * Pure deterministic Phase 4A Sprint 2 revenue reconciliation engine.
 * Reconciles meter readings, consumption, historical tariff schedules, billing records,
 * payments/allocations, and prepaid vending using exact `Decimal.js` arithmetic.
 * Read-only assurance: never modifies accounts or triggers adverse action (AGENTS.md C3–C5).
 */
export function reconcileRevenueTransactions(
  input: RevenueReconciliationInput,
  options?: RevenueReconciliationOptions,
): RevenueReconciliationReport {
  const estimateThreshold = options?.prolongedEstimateThreshold ?? 3;
  const tariffTolerance = new Decimal(options?.tariffVarianceToleranceZar ?? '1.00');

  const findings: RevenueDiscrepancyFinding[] = [];
  const counts: Record<RevenueDiscrepancyCategory, number> = {
    missing_meter_reading: 0,
    prolonged_estimated_reading: 0,
    unbilled_consumption: 0,
    duplicate_billing: 0,
    incorrect_tariff_charge: 0,
    unallocated_payment: 0,
    missing_vending_record: 0,
    unreconciled_account_balance: 0,
  };

  const pushFinding = (f: Omit<RevenueDiscrepancyFinding, 'findingFingerprint' | 'indicatorOnly'>) => {
    const findingFingerprint = computeRevenueFindingFingerprint({
      municipalityId: input.municipalityId,
      periodCode: input.periodCode,
      category: f.category,
      primaryEntityType: f.primaryEntityType,
      primaryEntityRef: f.primaryEntityRef,
    });
    counts[f.category] += 1;
    findings.push({
      ...f,
      findingFingerprint,
      indicatorOnly: true,
    });
  };

  const activeAccountIds = new Set(input.accounts.filter((a) => a.status === 'active').map((a) => a.id));
  const meterById = new Map(input.meters.map((m) => [m.id, m]));
  const readingsByMeterId = new Map<string, ReconciliationReadingSnapshot[]>();
  for (const r of input.readings) {
    const list = readingsByMeterId.get(r.meterId) ?? [];
    list.push(r);
    readingsByMeterId.set(r.meterId, list);
  }
  const vendingByMeterId = new Map<string, ReconciliationVendingSnapshot[]>();
  for (const v of input.vendingTransactions) {
    const list = vendingByMeterId.get(v.meterId) ?? [];
    list.push(v);
    vendingByMeterId.set(v.meterId, list);
  }

  // Non-reversed consumption billing records indexed by meterId and (accountId|meterId|serviceType)
  const activeConsumptionBillsByMeter = new Map<string, ReconciliationBillingSnapshot[]>();
  const duplicateBillingGroups = new Map<string, ReconciliationBillingSnapshot[]>();

  let totalBilledExclVat = ZERO;
  let totalBilledVat = ZERO;
  let totalBilledInclVat = ZERO;
  let totalExpectedTariffInclVat = ZERO;
  let totalEstimatedVariance = ZERO;

  for (const b of input.billingRecords) {
    if (b.isReversed) continue;
    totalBilledExclVat = totalBilledExclVat.plus(new Decimal(b.billedAmountExclVatZar));
    totalBilledVat = totalBilledVat.plus(new Decimal(b.vatAmountZar));
    totalBilledInclVat = totalBilledInclVat.plus(new Decimal(b.billedAmountInclVatZar));

    if (b.chargeType === 'consumption') {
      if (b.meterId) {
        const list = activeConsumptionBillsByMeter.get(b.meterId) ?? [];
        list.push(b);
        activeConsumptionBillsByMeter.set(b.meterId, list);
      }
      const dupKey = `${b.customerAccountId}|${b.meterId ?? 'NO_METER'}|${b.serviceType}`;
      const group = duplicateBillingGroups.get(dupKey) ?? [];
      group.push(b);
      duplicateBillingGroups.set(dupKey, group);
    }
  }

  // Check 1 & 7: Missing meter readings (active non-prepaid meters) & missing prepaid vending
  for (const meter of input.meters) {
    if (meter.status !== 'active') continue;
    if (!meter.customerAccountId || !activeAccountIds.has(meter.customerAccountId)) continue;

    if (meter.meterKind === 'prepaid') {
      const tokens = vendingByMeterId.get(meter.id) ?? [];
      if (tokens.length === 0) {
        pushFinding({
          category: 'missing_vending_record',
          severity: 'medium',
          primaryEntityType: 'meter',
          primaryEntityRef: meter.meterNumber,
          accountNumber: meter.accountNumber,
          meterNumber: meter.meterNumber,
          billingRef: null,
          tariffCode: meter.tariffCode,
          expectedAmountInclVatZar: null,
          actualAmountInclVatZar: '0.00',
          estimatedVarianceZar: null,
          summary: `Active prepaid ${meter.serviceType} meter ${meter.meterNumber} recorded zero vending transactions during ${input.periodCode}.`,
          evidenceJson: {
            periodCode: input.periodCode,
            meterKind: meter.meterKind,
            serviceType: meter.serviceType,
          },
        });
      }
    } else {
      const mReadings = readingsByMeterId.get(meter.id) ?? [];
      if (mReadings.length === 0) {
        pushFinding({
          category: 'missing_meter_reading',
          severity: 'medium',
          primaryEntityType: 'meter',
          primaryEntityRef: meter.meterNumber,
          accountNumber: meter.accountNumber,
          meterNumber: meter.meterNumber,
          billingRef: null,
          tariffCode: meter.tariffCode,
          expectedAmountInclVatZar: null,
          actualAmountInclVatZar: null,
          estimatedVarianceZar: null,
          summary: `Active ${meter.meterKind} ${meter.serviceType} meter ${meter.meterNumber} has no meter reading recorded in ${input.periodCode} (missing value not treated as zero).`,
          evidenceJson: {
            periodCode: input.periodCode,
            meterKind: meter.meterKind,
            serviceType: meter.serviceType,
          },
        });
      }
    }
  }

  // Check 2: Prolonged estimated meter readings
  const flaggedEstimatedMeters = new Set<string>();
  for (const r of input.readings) {
    if (
      r.isEstimated &&
      r.consecutiveEstimatedCount >= estimateThreshold &&
      !flaggedEstimatedMeters.has(r.meterId)
    ) {
      flaggedEstimatedMeters.add(r.meterId);
      const meter = meterById.get(r.meterId);
      pushFinding({
        category: 'prolonged_estimated_reading',
        severity: 'medium',
        primaryEntityType: 'meter',
        primaryEntityRef: r.meterNumber,
        accountNumber: meter?.accountNumber ?? null,
        meterNumber: r.meterNumber,
        billingRef: null,
        tariffCode: meter?.tariffCode ?? null,
        expectedAmountInclVatZar: null,
        actualAmountInclVatZar: null,
        estimatedVarianceZar: null,
        summary: `Meter ${r.meterNumber} has ${r.consecutiveEstimatedCount} consecutive estimated readings (threshold: ${estimateThreshold}) as of ${r.readingDate}.`,
        evidenceJson: {
          readingId: r.id,
          readingDate: r.readingDate,
          consecutiveEstimatedCount: r.consecutiveEstimatedCount,
          threshold: estimateThreshold,
        },
      });
    }
  }

  // Check 3: Unbilled consumption (positive consumption record with zero non-reversed consumption bills)
  for (const c of input.consumptions) {
    const units = new Decimal(c.consumptionUnits);
    if (units.lte(ZERO)) continue;
    const bills = activeConsumptionBillsByMeter.get(c.meterId) ?? [];
    if (bills.length === 0) {
      const meter = meterById.get(c.meterId);
      let expectedZar: string | null = null;
      let scheduleSha256: string | null = null;
      if (meter?.tariffCode) {
        const versions = input.tariffVersionsByCode.get(meter.tariffCode);
        const eff = versions ? resolveEffectiveTariffVersion(versions, c.readingEndDate) : null;
        if (eff) {
          const quote = calculateTariffCharge({
            version: eff,
            asOfDate: c.readingEndDate,
            consumptionUnits: c.consumptionUnits,
          });
          expectedZar = quote.totalInclVatZar;
          scheduleSha256 = quote.scheduleSha256;
          totalEstimatedVariance = totalEstimatedVariance.plus(new Decimal(expectedZar));
        }
      }
      pushFinding({
        category: 'unbilled_consumption',
        severity: 'high',
        primaryEntityType: 'consumption_record',
        primaryEntityRef: `${c.meterNumber}:${input.periodCode}`,
        accountNumber: c.accountNumber ?? meter?.accountNumber ?? null,
        meterNumber: c.meterNumber,
        billingRef: null,
        tariffCode: meter?.tariffCode ?? null,
        expectedAmountInclVatZar: expectedZar,
        actualAmountInclVatZar: '0.00',
        estimatedVarianceZar: expectedZar,
        summary: `Meter ${c.meterNumber} recorded ${c.consumptionUnits} ${c.unitOfMeasure} (${c.basis}) consumption in ${input.periodCode} with no corresponding consumption billing record.`,
        evidenceJson: {
          consumptionRecordId: c.id,
          consumptionUnits: c.consumptionUnits,
          unitOfMeasure: c.unitOfMeasure,
          basis: c.basis,
          scheduleSha256,
        },
      });
    }
  }

  // Check 4: Duplicate billing on same (account, meter, serviceType, period)
  for (const [, group] of duplicateBillingGroups.entries()) {
    if (group.length > 1) {
      const ordered = [...group].sort((a, b) => a.billingRef.localeCompare(b.billingRef));
      const duplicateRows = ordered.slice(1);
      const duplicateSum = duplicateRows.reduce(
        (acc, row) => acc.plus(new Decimal(row.billedAmountInclVatZar)),
        ZERO,
      );
      totalEstimatedVariance = totalEstimatedVariance.plus(absDecimal(duplicateSum));
      const first = ordered[0];
      if (!first) continue;
      pushFinding({
        category: 'duplicate_billing',
        severity: 'high',
        primaryEntityType: 'billing_record',
        primaryEntityRef: `${first.accountNumber}:${first.meterNumber ?? first.serviceType}:${input.periodCode}`,
        accountNumber: first.accountNumber,
        meterNumber: first.meterNumber,
        billingRef: duplicateRows.map((d) => d.billingRef).join(', '),
        tariffCode: first.tariffCode,
        expectedAmountInclVatZar: first.billedAmountInclVatZar,
        actualAmountInclVatZar: ordered
          .reduce((acc, row) => acc.plus(new Decimal(row.billedAmountInclVatZar)), ZERO)
          .toFixed(2),
        estimatedVarianceZar: duplicateSum.toFixed(2),
        summary: `${ordered.length} non-reversed ${first.serviceType} consumption billing records detected for account ${first.accountNumber} (${first.meterNumber ?? 'unmetered'}) in ${input.periodCode}.`,
        evidenceJson: {
          billingRefs: ordered.map((r) => r.billingRef),
          duplicateCount: duplicateRows.length,
        },
      });
    }
  }

  // Check 5: Incorrect tariff charge vs exact historical Decimal.js tariff calculation
  for (const b of input.billingRecords) {
    if (b.isReversed || b.chargeType !== 'consumption') continue;
    if (!b.tariffCode || b.billedUnits === null) continue;
    const versions = input.tariffVersionsByCode.get(b.tariffCode);
    if (!versions || versions.length === 0) continue;
    const effectiveVersion = resolveEffectiveTariffVersion(versions, b.billingDate);
    if (!effectiveVersion) continue;

    const quote = calculateTariffCharge({
      version: effectiveVersion,
      asOfDate: b.billingDate,
      consumptionUnits: b.billedUnits,
    });
    const expectedIncl = new Decimal(quote.totalInclVatZar);
    const actualIncl = new Decimal(b.billedAmountInclVatZar);
    totalExpectedTariffInclVat = totalExpectedTariffInclVat.plus(expectedIncl);

    const diff = actualIncl.minus(expectedIncl);
    if (absDecimal(diff).gt(tariffTolerance)) {
      totalEstimatedVariance = totalEstimatedVariance.plus(absDecimal(diff));
      pushFinding({
        category: 'incorrect_tariff_charge',
        severity: 'high',
        primaryEntityType: 'billing_record',
        primaryEntityRef: b.billingRef,
        accountNumber: b.accountNumber,
        meterNumber: b.meterNumber,
        billingRef: b.billingRef,
        tariffCode: b.tariffCode,
        expectedAmountInclVatZar: expectedIncl.toFixed(2),
        actualAmountInclVatZar: actualIncl.toFixed(2),
        estimatedVarianceZar: absDecimal(diff).toFixed(2),
        summary: `Billing record ${b.billingRef} (${b.billedUnits} ${effectiveVersion.unitOfMeasure} on ${b.billingDate}) billed R ${actualIncl.toFixed(2)} vs expected R ${expectedIncl.toFixed(2)} under ${b.tariffCode} v${effectiveVersion.versionNumber} (variance R ${diff.toFixed(2)}).`,
        evidenceJson: {
          billingRecordId: b.id,
          billingDate: b.billingDate,
          tariffVersionNumber: effectiveVersion.versionNumber,
          scheduleSha256: quote.scheduleSha256,
          signedVarianceZar: diff.toFixed(2),
          toleranceZar: tariffTolerance.toFixed(2),
        },
      });
    }
  }

  // Check 6 & 8: Unallocated payments & payment allocation balance discrepancies
  let totalPayments = ZERO;
  let totalAllocatedPayments = ZERO;
  let totalUnallocatedPayments = ZERO;

  for (const p of input.payments) {
    if (p.allocationStatus === 'reversed') continue;
    const amt = new Decimal(p.amountZar);
    const unalloc = new Decimal(p.unallocatedAmountZar);
    const allocSum = new Decimal(p.allocatedSumZar);

    totalPayments = totalPayments.plus(amt);
    totalUnallocatedPayments = totalUnallocatedPayments.plus(unalloc);
    totalAllocatedPayments = totalAllocatedPayments.plus(allocSum);

    if (p.allocationStatus === 'unallocated' || unalloc.gt(ZERO) || !p.customerAccountId) {
      const flaggedAmt = unalloc.gt(ZERO) ? unalloc : amt;
      totalEstimatedVariance = totalEstimatedVariance.plus(flaggedAmt);
      pushFinding({
        category: 'unallocated_payment',
        severity: 'medium',
        primaryEntityType: 'payment',
        primaryEntityRef: p.paymentRef,
        accountNumber: p.accountNumber,
        meterNumber: null,
        billingRef: null,
        tariffCode: null,
        expectedAmountInclVatZar: amt.toFixed(2),
        actualAmountInclVatZar: allocSum.toFixed(2),
        estimatedVarianceZar: flaggedAmt.toFixed(2),
        summary: `Payment ${p.paymentRef} (${p.channel}, R ${amt.toFixed(2)} on ${p.paymentDate}) has R ${flaggedAmt.toFixed(2)} unallocated (${p.allocationStatus}).`,
        evidenceJson: {
          paymentId: p.id,
          channel: p.channel,
          allocationStatus: p.allocationStatus,
          hasAccountLink: Boolean(p.customerAccountId),
        },
      });
    } else {
      const expectedAllocated = amt.minus(unalloc);
      const balanceGap = absDecimal(expectedAllocated.minus(allocSum));
      if (balanceGap.gt(CENT_TOLERANCE)) {
        totalEstimatedVariance = totalEstimatedVariance.plus(balanceGap);
        pushFinding({
          category: 'unreconciled_account_balance',
          severity: 'high',
          primaryEntityType: 'payment',
          primaryEntityRef: p.paymentRef,
          accountNumber: p.accountNumber,
          meterNumber: null,
          billingRef: null,
          tariffCode: null,
          expectedAmountInclVatZar: expectedAllocated.toFixed(2),
          actualAmountInclVatZar: allocSum.toFixed(2),
          estimatedVarianceZar: balanceGap.toFixed(2),
          summary: `Payment ${p.paymentRef} marked ${p.allocationStatus} (R ${expectedAllocated.toFixed(2)}) but linked allocations total R ${allocSum.toFixed(2)} (gap R ${balanceGap.toFixed(2)}).`,
          evidenceJson: {
            paymentId: p.id,
            expectedAllocatedZar: expectedAllocated.toFixed(2),
            actualAllocatedSumZar: allocSum.toFixed(2),
          },
        });
      }
    }
  }

  let totalVendingAmount = ZERO;
  let totalVendingUnits = ZERO;
  for (const v of input.vendingTransactions) {
    totalVendingAmount = totalVendingAmount.plus(new Decimal(v.amountPaidZar));
    totalVendingUnits = totalVendingUnits.plus(new Decimal(v.unitsVended));
  }

  return {
    periodCode: input.periodCode,
    totals: {
      periodCode: input.periodCode,
      accountsEvaluated: input.accounts.length,
      metersEvaluated: input.meters.length,
      readingsEvaluated: input.readings.length,
      consumptionsEvaluated: input.consumptions.length,
      billingRecordsEvaluated: input.billingRecords.length,
      paymentsEvaluated: input.payments.length,
      vendingTransactionsEvaluated: input.vendingTransactions.length,
      totalBilledExclVatZar: totalBilledExclVat.toFixed(2),
      totalBilledVatZar: totalBilledVat.toFixed(2),
      totalBilledInclVatZar: totalBilledInclVat.toFixed(2),
      totalExpectedTariffInclVatZar: totalExpectedTariffInclVat.toFixed(2),
      totalPaymentsZar: totalPayments.toFixed(2),
      totalAllocatedPaymentsZar: totalAllocatedPayments.toFixed(2),
      totalUnallocatedPaymentsZar: totalUnallocatedPayments.toFixed(2),
      totalVendingAmountZar: totalVendingAmount.toFixed(2),
      totalVendingUnits: totalVendingUnits.toFixed(4),
      totalEstimatedVarianceZar: totalEstimatedVariance.toFixed(2),
    },
    findingCountsByCategory: counts,
    findings,
  };
}

export interface GroundTruthRevenueAnomaly {
  category: RevenueDiscrepancyCategory;
  primaryEntityRef: string;
  description: string;
}

export interface ReconciliationAccuracyMetrics {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1Score: number;
}

/**
 * Evaluates precision, recall, and F1 score against a labelled synthetic ground-truth anomaly set
 * (Phase 4 §20 acceptance target: >= 95% precision and recall on agreed labelled anomaly datasets).
 */
export function evaluateRevenueReconciliationAccuracy(
  findings: readonly RevenueDiscrepancyFinding[],
  groundTruth: readonly GroundTruthRevenueAnomaly[],
): ReconciliationAccuracyMetrics {
  const keyOf = (category: string, ref: string) => `${category}|${ref.toUpperCase()}`;
  const expected = new Set(groundTruth.map((g) => keyOf(g.category, g.primaryEntityRef)));
  const detected = new Set(findings.map((f) => keyOf(f.category, f.primaryEntityRef)));

  let tp = 0;
  let fp = 0;
  for (const key of detected) {
    if (expected.has(key)) tp += 1;
    else fp += 1;
  }
  let fn = 0;
  for (const key of expected) {
    if (!detected.has(key)) fn += 1;
  }

  const precision = tp + fp === 0 ? 1 : Number((tp / (tp + fp)).toFixed(4));
  const recall = tp + fn === 0 ? 1 : Number((tp / (tp + fn)).toFixed(4));
  const f1Score =
    precision + recall === 0 ? 0 : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));

  return {
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    precision,
    recall,
    f1Score,
  };
}
