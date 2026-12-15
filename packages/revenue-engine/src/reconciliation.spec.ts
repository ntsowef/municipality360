import Decimal from 'decimal.js';

import {
  billingPeriodInputSchema,
  billingRecordInputSchema,
  computeBillingFingerprint,
  computePaymentFingerprint,
  computeReadingFingerprint,
  computeVendingFingerprint,
  consumptionRecordInputSchema,
  evaluateRevenueReconciliationAccuracy,
  generateSyntheticRevenueDataset,
  generateSyntheticRevenueTransactions,
  meterReadingInputSchema,
  paymentAllocationInputSchema,
  paymentInputSchema,
  reconcileRevenueTransactions,
  REVENUE_METRO_CODES,
  vendingTransactionInputSchema,
  type ReconciliationBillingSnapshot,
  type ReconciliationConsumptionSnapshot,
  type ReconciliationMeterSnapshot,
  type ReconciliationPaymentSnapshot,
  type ReconciliationReadingSnapshot,
  type ReconciliationVendingSnapshot,
  type TariffVersionDescriptor,
} from './index.js';

function buildSnapshotForPeriod(
  metro: (typeof REVENUE_METRO_CODES)[number],
  periodCode: '2026-06' | '2026-07',
) {
  const master = generateSyntheticRevenueDataset(metro, { accountCount: 12 });
  const tx = generateSyntheticRevenueTransactions(metro, { accountCount: 12 });

  const accounts = master.accounts.map((a, idx) => ({
    id: `acc-${idx + 1}`,
    accountNumber: a.accountNumber,
    status: a.status,
    isIndigentFlagged: a.isIndigentFlagged,
  }));
  const accIdByNo = new Map(accounts.map((a) => [a.accountNumber, a.id]));

  const meters: ReconciliationMeterSnapshot[] = master.meters.map((m, idx) => ({
    id: `mtr-${idx + 1}`,
    meterNumber: m.meterNumber,
    serviceType: m.serviceType,
    meterKind: m.meterKind,
    status: m.status,
    customerAccountId: m.accountNumber ? (accIdByNo.get(m.accountNumber) ?? null) : null,
    accountNumber: m.accountNumber ?? null,
    tariffCode: m.tariffCode ?? null,
    unitOfMeasure: m.unitOfMeasure,
  }));
  const meterIdByNo = new Map(meters.map((m) => [m.meterNumber, m.id]));

  const tariffVersionsByCode = new Map<string, TariffVersionDescriptor[]>();
  for (const t of master.tariffs) {
    const list = tariffVersionsByCode.get(t.code) ?? [];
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
    tariffVersionsByCode.set(t.code, list);
  }

  const readings: ReconciliationReadingSnapshot[] = tx.meterReadings
    .filter((r) => r.periodCode === periodCode)
    .map((r, idx) => ({
      id: `rd-${idx + 1}`,
      meterId: meterIdByNo.get(r.meterNumber)!,
      meterNumber: r.meterNumber,
      readingDate: r.readingDate,
      readingType: r.readingType,
      consumptionUnits: r.consumptionUnits ?? null,
      isEstimated: r.isEstimated,
      consecutiveEstimatedCount: r.consecutiveEstimatedCount,
    }));

  const consumptions: ReconciliationConsumptionSnapshot[] = tx.consumptionRecords
    .filter((c) => c.periodCode === periodCode)
    .map((c, idx) => ({
      id: `cons-${idx + 1}`,
      meterId: meterIdByNo.get(c.meterNumber)!,
      meterNumber: c.meterNumber,
      customerAccountId: c.accountNumber ? (accIdByNo.get(c.accountNumber) ?? null) : null,
      accountNumber: c.accountNumber ?? null,
      consumptionUnits: c.consumptionUnits,
      unitOfMeasure: c.unitOfMeasure,
      basis: c.basis,
      readingEndDate: c.readingEndDate,
    }));

  const billingRecords: ReconciliationBillingSnapshot[] = tx.billingRecords
    .filter((b) => b.periodCode === periodCode)
    .map((b, idx) => ({
      id: `bill-${idx + 1}`,
      billingRef: b.billingRef,
      customerAccountId: accIdByNo.get(b.accountNumber)!,
      accountNumber: b.accountNumber,
      meterId: b.meterNumber ? (meterIdByNo.get(b.meterNumber) ?? null) : null,
      meterNumber: b.meterNumber ?? null,
      tariffCode: b.tariffCode ?? null,
      serviceType: b.serviceType,
      chargeType: b.chargeType,
      billedUnits: b.billedUnits ?? null,
      billedAmountExclVatZar: b.billedAmountExclVatZar,
      vatAmountZar: b.vatAmountZar,
      billedAmountInclVatZar: b.billedAmountInclVatZar,
      billingDate: b.billingDate,
      isReversed: b.isReversed,
    }));

  const allocSumByPayRef = new Map<string, Decimal>();
  for (const a of tx.paymentAllocations) {
    const prev = allocSumByPayRef.get(a.paymentRef) ?? new Decimal(0);
    allocSumByPayRef.set(a.paymentRef, prev.plus(new Decimal(a.allocatedAmountZar)));
  }

  const payments: ReconciliationPaymentSnapshot[] = tx.payments
    .filter((p) => p.periodCode === periodCode)
    .map((p, idx) => ({
      id: `pay-${idx + 1}`,
      paymentRef: p.paymentRef,
      customerAccountId: p.accountNumber ? (accIdByNo.get(p.accountNumber) ?? null) : null,
      accountNumber: p.accountNumber ?? null,
      paymentDate: p.paymentDate,
      amountZar: p.amountZar,
      unallocatedAmountZar: p.unallocatedAmountZar,
      channel: p.channel,
      allocationStatus: p.allocationStatus,
      allocatedSumZar: (allocSumByPayRef.get(p.paymentRef) ?? new Decimal(0)).toFixed(2),
    }));

  const vendingTransactions: ReconciliationVendingSnapshot[] = tx.vendingTransactions
    .filter((v) => v.periodCode === periodCode)
    .map((v, idx) => ({
      id: `vend-${idx + 1}`,
      tokenRef: v.tokenRef,
      meterId: meterIdByNo.get(v.meterNumber)!,
      meterNumber: v.meterNumber,
      customerAccountId: v.accountNumber ? (accIdByNo.get(v.accountNumber) ?? null) : null,
      unitsVended: v.unitsVended,
      amountPaidZar: v.amountPaidZar,
      freeBasicUnits: v.freeBasicUnits,
      vendedAt: v.vendedAt,
    }));

  return {
    snapshot: {
      municipalityId: '019b1000-0000-7000-8000-000000000001',
      periodCode,
      periodEndDate: periodCode === '2026-06' ? '2026-06-30' : '2026-07-31',
      accounts,
      meters,
      tariffVersionsByCode,
      readings,
      consumptions,
      billingRecords,
      payments,
      vendingTransactions,
    },
    groundTruth: periodCode === '2026-07' ? tx.groundTruthAnomalies202607 : [],
    tx,
  };
}

describe('@m360/revenue-engine — Phase 4A Sprint 2 transactional reconciliation', () => {
  it('validates all transactional Zod schemas and computes deterministic SHA-256 fingerprints', () => {
    const tx = generateSyntheticRevenueTransactions('NMA', { accountCount: 12 });
    for (const p of tx.billingPeriods) expect(billingPeriodInputSchema.safeParse(p).success).toBe(true);
    for (const r of tx.meterReadings) expect(meterReadingInputSchema.safeParse(r).success).toBe(true);
    for (const c of tx.consumptionRecords)
      expect(consumptionRecordInputSchema.safeParse(c).success).toBe(true);
    for (const b of tx.billingRecords) expect(billingRecordInputSchema.safeParse(b).success).toBe(true);
    // Ensure every generated billingRef, paymentRef, and tokenRef is globally unique within the dataset
    expect(new Set(tx.billingRecords.map((b) => b.billingRef)).size).toBe(tx.billingRecords.length);
    expect(new Set(tx.payments.map((p) => p.paymentRef)).size).toBe(tx.payments.length);
    expect(new Set(tx.vendingTransactions.map((v) => v.tokenRef)).size).toBe(tx.vendingTransactions.length);
    for (const pay of tx.payments) expect(paymentInputSchema.safeParse(pay).success).toBe(true);
    for (const alloc of tx.paymentAllocations)
      expect(paymentAllocationInputSchema.safeParse(alloc).success).toBe(true);
    for (const v of tx.vendingTransactions)
      expect(vendingTransactionInputSchema.safeParse(v).success).toBe(true);

    // Reject invalid unallocatedAmountZar > amountZar and endDate < startDate
    expect(
      paymentInputSchema.safeParse({
        paymentRef: 'BAD-PAY',
        paymentDate: '2026-07-01',
        amountZar: '100.00',
        unallocatedAmountZar: '150.00',
        channel: 'eft',
        allocationStatus: 'unallocated',
      }).success,
    ).toBe(false);
    expect(
      billingPeriodInputSchema.safeParse({
        periodCode: '2026-07',
        financialYearEnd: 2027,
        startDate: '2026-07-31',
        endDate: '2026-07-01',
      }).success,
    ).toBe(false);

    expect(
      computeReadingFingerprint({
        meterNumber: 'M1',
        readingDate: '2026-07-22',
        readingType: 'actual',
        currentValue: '1020',
      }),
    ).toBe(
      computeReadingFingerprint({
        meterNumber: 'm1',
        readingDate: '2026-07-22',
        readingType: 'ACTUAL',
        currentValue: '1020.0000',
      }),
    );
    expect(
      computeBillingFingerprint({
        billingRef: 'B1',
        accountNumber: 'A1',
        periodCode: '2026-07',
        serviceType: 'water',
        chargeType: 'consumption',
        billedAmountInclVatZar: '848.07',
      }),
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(
      computePaymentFingerprint({
        paymentRef: 'P1',
        paymentDate: '2026-07-28',
        amountZar: '1450',
        channel: 'eft',
      }),
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(
      computeVendingFingerprint({
        tokenRef: 'T1',
        meterNumber: 'M1',
        vendedAt: '2026-07-12T10:30:00Z',
        unitsVended: '220',
        amountPaidZar: '726.4',
      }),
    ).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reconciles historical FY2025/26 period (2026-06) with zero false positives and achieves 100% precision & recall on labelled FY2026/27 (2026-07) anomalies across all 8 SA metros', () => {
    for (const metro of REVENUE_METRO_CODES) {
      // Clean historical FY2025/26 period -> 0 discrepancies
      const june = buildSnapshotForPeriod(metro, '2026-06');
      const juneReport = reconcileRevenueTransactions(june.snapshot);
      expect(juneReport.findings).toHaveLength(0);
      expect(juneReport.totals.totalBilledInclVatZar).toBe(juneReport.totals.totalExpectedTariffInclVatZar);

      // Anomalous FY2026/27 period -> 8 labelled anomalies detected with 100% precision & recall
      const july = buildSnapshotForPeriod(metro, '2026-07');
      const julyReport = reconcileRevenueTransactions(july.snapshot);
      const accuracy = evaluateRevenueReconciliationAccuracy(julyReport.findings, july.groundTruth);

      expect(accuracy.truePositives).toBe(8);
      expect(accuracy.falsePositives).toBe(0);
      expect(accuracy.falseNegatives).toBe(0);
      expect(accuracy.precision).toBe(1);
      expect(accuracy.recall).toBe(1);
      expect(accuracy.f1Score).toBe(1);

      // Every finding must be strictly indicatorOnly = true (AGENTS.md C4) with SHA-256 fingerprint
      for (const finding of julyReport.findings) {
        expect(finding.indicatorOnly).toBe(true);
        expect(finding.findingFingerprint).toMatch(/^[0-9a-f]{64}$/);
      }

      // Verify exact cent-level tariff variance on stale FY2025/26 vs FY2026/27 water bill:
      // Expected R 848.07 vs Billed R 781.66 -> variance R 66.41
      const tariffFinding = julyReport.findings.find((f) => f.category === 'incorrect_tariff_charge');
      expect(tariffFinding).toBeDefined();
      expect(tariffFinding?.expectedAmountInclVatZar).toBe('848.07');
      expect(tariffFinding?.actualAmountInclVatZar).toBe('781.66');
      expect(tariffFinding?.estimatedVarianceZar).toBe('66.41');
    }
  });
});
