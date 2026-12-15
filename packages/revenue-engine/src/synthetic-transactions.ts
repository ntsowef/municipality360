import Decimal from 'decimal.js';

import type { GroundTruthRevenueAnomaly } from './reconciliation.js';
import { generateSyntheticRevenueDataset, type RevenueMetroCode } from './synthetic-revenue.js';
import {
  calculateTariffCharge,
  resolveEffectiveTariffVersion,
  type TariffVersionDescriptor,
} from './tariff-engine.js';
import type {
  BillingPeriodInput,
  BillingRecordInput,
  ConsumptionRecordInput,
  MeterReadingInput,
  PaymentAllocationInput,
  PaymentInput,
  VendingTransactionInput,
} from './transaction-types.js';

export interface SyntheticRevenueTransactionDataset {
  metroCode: RevenueMetroCode;
  isSynthetic: true;
  billingPeriods: BillingPeriodInput[];
  meterReadings: MeterReadingInput[];
  consumptionRecords: ConsumptionRecordInput[];
  billingRecords: BillingRecordInput[];
  payments: PaymentInput[];
  paymentAllocations: PaymentAllocationInput[];
  vendingTransactions: VendingTransactionInput[];
  /** Labelled ground-truth anomalies injected in period `2026-07` for precision/recall verification. */
  groundTruthAnomalies202607: GroundTruthRevenueAnomaly[];
}

/**
 * Generates deterministic, zero-PII synthetic transactional revenue data across two consecutive
 * municipal financial years (`2026-06` FY2025/26 and `2026-07` FY2026/27) for any of the 8 SA metros.
 * Period `2026-06` is fully reconciled; period `2026-07` injects all 8 labelled Sprint 2 anomaly classes
 * aligned with Phase 4 §19 scenarios 1–4.
 */
export function generateSyntheticRevenueTransactions(
  metroCode: RevenueMetroCode,
  options?: { accountCount?: number },
): SyntheticRevenueTransactionDataset {
  const accountCount = Math.max(10, Math.min(options?.accountCount ?? 12, 200));
  const master = generateSyntheticRevenueDataset(metroCode, {
    accountCount,
    includeInvalidSamples: false,
  });

  const tariffMap = new Map<string, TariffVersionDescriptor[]>();
  for (const t of master.tariffs) {
    const list = tariffMap.get(t.code) ?? [];
    list.push({
      tariffCode: t.code,
      tariffName: t.name,
      serviceType: t.serviceType,
      unitOfMeasure: t.unitOfMeasure,
      versionNumber: t.versionNumber,
      status: t.status,
      effectiveFrom: t.effectiveFrom,
      effectiveTo: t.effectiveTo ?? null,
      vatRatePct: t.vatRatePct,
      councilResolutionRef: t.councilResolutionRef ?? null,
      components: t.components,
    });
    tariffMap.set(t.code, list);
  }

  const billingPeriods: BillingPeriodInput[] = [
    {
      periodCode: '2026-06',
      financialYearEnd: 2026,
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      status: 'closed',
      isSynthetic: true,
    },
    {
      periodCode: '2026-07',
      financialYearEnd: 2027,
      startDate: '2026-07-01',
      endDate: '2026-07-31',
      status: 'open',
      isSynthetic: true,
    },
  ];

  const meterReadings: MeterReadingInput[] = [];
  const consumptionRecords: ConsumptionRecordInput[] = [];
  const billingRecords: BillingRecordInput[] = [];
  const payments: PaymentInput[] = [];
  const paymentAllocations: PaymentAllocationInput[] = [];
  const vendingTransactions: VendingTransactionInput[] = [];
  const groundTruthAnomalies202607: GroundTruthRevenueAnomaly[] = [];

  const activeAccountSet = new Set(
    master.accounts.filter((a) => a.status === 'active').map((a) => a.accountNumber),
  );

  // Target specific deterministic active meters for the 8 labelled anomaly classes in 2026-07:
  // Account #3 water -> missing_meter_reading
  // Account #4 water -> prolonged_estimated_reading (4 consecutive estimates)
  // Account #5 water -> unbilled_consumption
  // Account #6 water -> duplicate_billing
  // Account #7 water -> incorrect_tariff_charge (stale FY2025/26 rate applied on 2026-07-25!)
  // Account #8 prepaid elec -> missing_vending_record
  // Account #9 payment -> unreconciled_account_balance (marked allocated, partial allocation lines)
  // Standalone EFT payment -> unallocated_payment
  const accOf = (idx: number) => `SYNTH-ACC-${metroCode}-${String(idx).padStart(4, '0')}`;
  const waterMtrOf = (idx: number) => `SYNTH-MTR-W-${metroCode}-${String(idx).padStart(4, '0')}`;
  const elecMtrOf = (idx: number) => `SYNTH-MTR-E-${metroCode}-${String(idx).padStart(4, '0')}`;

  for (const period of billingPeriods) {
    const isJuly = period.periodCode === '2026-07';
    const billingDate = isJuly ? '2026-07-25' : '2026-06-25';
    const dueDate = isJuly ? '2026-08-25' : '2026-07-25';
    const readingDate = isJuly ? '2026-07-22' : '2026-06-22';

    for (const meter of master.meters) {
      if (meter.status !== 'active' || !meter.accountNumber || !activeAccountSet.has(meter.accountNumber)) {
        continue;
      }

      // Prepaid meters emit VendingTransactions instead of cyclic readings/bills
      if (meter.meterKind === 'prepaid') {
        if (isJuly && meter.meterNumber === elecMtrOf(6)) {
          groundTruthAnomalies202607.push({
            category: 'missing_vending_record',
            primaryEntityRef: meter.meterNumber,
            description: 'Active prepaid electricity meter with zero vending tokens in 2026-07.',
          });
          continue;
        }
        vendingTransactions.push({
          tokenRef: `TOK-${metroCode}-${period.periodCode}-${meter.serviceType === 'water' ? 'W' : 'E'}-${meter.meterNumber.slice(-4)}`,
          meterNumber: meter.meterNumber,
          accountNumber: meter.accountNumber,
          tariffCode: meter.tariffCode ?? null,
          periodCode: period.periodCode,
          vendedAt: `${isJuly ? '2026-07-12' : '2026-06-12'}T10:30:00Z`,
          unitsVended: '220.0000',
          unitOfMeasure: meter.unitOfMeasure === 'kL' ? 'kL' : 'kWh',
          amountPaidZar: isJuly ? '726.40' : '652.80',
          arrearsDeductionZar: '0.00',
          freeBasicUnits: '50.0000',
          channel: 'easypay_vending',
          sourceRecordRef: `vend:${metroCode}:${period.periodCode}:${meter.meterNumber}`,
          isSynthetic: true,
        });
        continue;
      }

      // Missing meter reading in 2026-07 for account #3 water meter
      if (isJuly && meter.meterNumber === waterMtrOf(3)) {
        groundTruthAnomalies202607.push({
          category: 'missing_meter_reading',
          primaryEntityRef: meter.meterNumber,
          description: 'Active conventional water meter missing reading in 2026-07.',
        });
        continue;
      }

      const isWater = meter.serviceType === 'water';
      const unitsStr = isWater
        ? meter.meterNumber === waterMtrOf(7)
          ? '25.0000'
          : meter.meterNumber === waterMtrOf(5)
            ? '18.5000'
            : '20.0000'
        : '450.0000';

      const prevVal = new Decimal(isJuly ? '1020.0000' : '1000.0000');
      const currVal = prevVal.plus(new Decimal(unitsStr));

      const isProlongedEstimate = isJuly && meter.meterNumber === waterMtrOf(4);
      if (isProlongedEstimate) {
        groundTruthAnomalies202607.push({
          category: 'prolonged_estimated_reading',
          primaryEntityRef: meter.meterNumber,
          description: '4 consecutive estimated water readings in 2026-07.',
        });
      }

      meterReadings.push({
        meterNumber: meter.meterNumber,
        periodCode: period.periodCode,
        readingDate,
        readingType: isProlongedEstimate
          ? 'estimated'
          : meter.meterKind === 'smart_ami'
            ? 'smart_ami'
            : 'actual',
        previousValue: prevVal.toFixed(4),
        currentValue: currVal.toFixed(4),
        consumptionUnits: unitsStr,
        unitOfMeasure: meter.unitOfMeasure,
        isEstimated: isProlongedEstimate,
        consecutiveEstimatedCount: isProlongedEstimate ? 4 : 0,
        sourceRecordRef: `read:${metroCode}:${period.periodCode}:${meter.meterNumber}`,
        isSynthetic: true,
      });

      consumptionRecords.push({
        meterNumber: meter.meterNumber,
        accountNumber: meter.accountNumber,
        periodCode: period.periodCode,
        consumptionUnits: unitsStr,
        unitOfMeasure: meter.unitOfMeasure,
        basis: isProlongedEstimate
          ? 'estimated'
          : meter.meterKind === 'smart_ami'
            ? 'verified_ami'
            : 'actual',
        readingStartDate: period.startDate,
        readingEndDate: readingDate,
        sourceRecordRef: `cons:${metroCode}:${period.periodCode}:${meter.meterNumber}`,
        isSynthetic: true,
      });

      // Unbilled consumption in 2026-07 for account #5 water meter
      if (isJuly && meter.meterNumber === waterMtrOf(5)) {
        groundTruthAnomalies202607.push({
          category: 'unbilled_consumption',
          primaryEntityRef: `${meter.meterNumber}:2026-07`,
          description: '18.5 kL water consumption recorded with no consumption billing record.',
        });
        continue;
      }

      // Compute exact historical tariff charge for billingDate
      const versions = meter.tariffCode ? tariffMap.get(meter.tariffCode) : undefined;
      const effVersion = versions ? resolveEffectiveTariffVersion(versions, billingDate) : null;
      if (!effVersion) continue;

      const expectedQuote = calculateTariffCharge({
        version: effVersion,
        asOfDate: billingDate,
        consumptionUnits: unitsStr,
      });

      let billedExcl = expectedQuote.subtotalExclVatZar;
      let billedVat = expectedQuote.totalVatZar;
      let billedIncl = expectedQuote.totalInclVatZar;

      const billingRef = `BILL-${metroCode}-${period.periodCode}-${isWater ? 'W' : 'E'}-${meter.meterNumber.slice(-4)}`;

      // Incorrect tariff charge in 2026-07 for account #7 water meter: apply stale FY2025/26 v1 rate!
      if (isJuly && meter.meterNumber === waterMtrOf(7) && versions) {
        const staleFy26 = resolveEffectiveTariffVersion(versions, '2026-06-25');
        if (staleFy26) {
          const staleQuote = calculateTariffCharge({
            version: staleFy26,
            asOfDate: '2026-06-25',
            consumptionUnits: unitsStr,
          });
          billedExcl = staleQuote.subtotalExclVatZar;
          billedVat = staleQuote.totalVatZar;
          billedIncl = staleQuote.totalInclVatZar;
          groundTruthAnomalies202607.push({
            category: 'incorrect_tariff_charge',
            primaryEntityRef: billingRef,
            description: 'Stale FY2025/26 v1 water tariff erroneously applied on 2026-07-25 bill.',
          });
        }
      }

      billingRecords.push({
        billingRef,
        accountNumber: meter.accountNumber,
        meterNumber: meter.meterNumber,
        tariffCode: meter.tariffCode ?? null,
        periodCode: period.periodCode,
        serviceType: meter.serviceType,
        chargeType: 'consumption',
        billedUnits: unitsStr,
        billedAmountExclVatZar: billedExcl,
        vatAmountZar: billedVat,
        billedAmountInclVatZar: billedIncl,
        billingDate,
        dueDate,
        isReversed: false,
        sourceRecordRef: `erp-bill:${metroCode}:${period.periodCode}:${meter.meterNumber}`,
        isSynthetic: true,
      });

      // Duplicate billing in 2026-07 for account #6 water meter
      if (isJuly && meter.meterNumber === waterMtrOf(6)) {
        const dupRef = `${billingRef}-DUP`;
        billingRecords.push({
          billingRef: dupRef,
          accountNumber: meter.accountNumber,
          meterNumber: meter.meterNumber,
          tariffCode: meter.tariffCode ?? null,
          periodCode: period.periodCode,
          serviceType: meter.serviceType,
          chargeType: 'consumption',
          billedUnits: unitsStr,
          billedAmountExclVatZar: billedExcl,
          vatAmountZar: billedVat,
          billedAmountInclVatZar: billedIncl,
          billingDate,
          dueDate,
          isReversed: false,
          sourceRecordRef: `erp-bill-dup:${metroCode}:${period.periodCode}:${meter.meterNumber}`,
          isSynthetic: true,
        });
        groundTruthAnomalies202607.push({
          category: 'duplicate_billing',
          primaryEntityRef: `${meter.accountNumber}:${meter.meterNumber}:2026-07`,
          description: 'Duplicate non-reversed consumption bill issued for identical water meter and period.',
        });
      }
    }

    // Payments & allocations for accounts 1, 2, 9 (and unallocated EFT in 2026-07)
    for (const accIdx of [1, 2, 9]) {
      const accNo = accOf(accIdx);
      const accBills = billingRecords.filter(
        (b) => b.accountNumber === accNo && b.periodCode === period.periodCode && !b.isReversed,
      );
      const firstBill = accBills[0];
      if (!firstBill) continue;

      const payRef = `PAY-${metroCode}-${period.periodCode}-${String(accIdx).padStart(4, '0')}`;
      const payAmt = new Decimal(firstBill.billedAmountInclVatZar);
      const isAllocationGap = isJuly && accIdx === 9;
      const allocAmt = isAllocationGap ? payAmt.minus(new Decimal('150.00')) : payAmt;

      payments.push({
        paymentRef: payRef,
        accountNumber: accNo,
        periodCode: period.periodCode,
        paymentDate: isJuly ? '2026-07-28' : '2026-06-28',
        amountZar: payAmt.toFixed(2),
        unallocatedAmountZar: '0.00',
        channel: accIdx === 1 ? 'eft' : accIdx === 2 ? 'debit_order' : 'easypay',
        allocationStatus: 'allocated',
        sourceRecordRef: `cashbook:${metroCode}:${period.periodCode}:${accIdx}`,
        isSynthetic: true,
      });

      paymentAllocations.push({
        paymentRef: payRef,
        accountNumber: accNo,
        billingRef: firstBill.billingRef,
        allocatedAmountZar: allocAmt.toFixed(2),
        allocatedAt: `${isJuly ? '2026-07-28' : '2026-06-28'}T14:00:00Z`,
        isSynthetic: true,
      });

      if (isAllocationGap) {
        groundTruthAnomalies202607.push({
          category: 'unreconciled_account_balance',
          primaryEntityRef: payRef,
          description:
            'Payment marked allocated but allocation lines fall R 150.00 short of payment receipt.',
        });
      }
    }

    if (isJuly) {
      const unallocRef = `PAY-${metroCode}-2026-07-UNALLOC-01`;
      payments.push({
        paymentRef: unallocRef,
        accountNumber: null,
        periodCode: '2026-07',
        paymentDate: '2026-07-29',
        amountZar: '1450.00',
        unallocatedAmountZar: '1450.00',
        channel: 'eft',
        allocationStatus: 'unallocated',
        sourceRecordRef: `cashbook:${metroCode}:2026-07:unalloc-1`,
        isSynthetic: true,
      });
      groundTruthAnomalies202607.push({
        category: 'unallocated_payment',
        primaryEntityRef: unallocRef,
        description: 'Unallocated EFT suspense receipt with no customer account match.',
      });
    }
  }

  return {
    metroCode,
    isSynthetic: true,
    billingPeriods,
    meterReadings,
    consumptionRecords,
    billingRecords,
    payments,
    paymentAllocations,
    vendingTransactions,
    groundTruthAnomalies202607,
  };
}
