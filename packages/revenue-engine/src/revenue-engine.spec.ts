import {
  calculateTariffCharge,
  computeTariffScheduleSha256,
  doEffectiveWindowsOverlap,
  generateSyntheticRevenueDataset,
  maskAccountHolderName,
  resolveEffectiveTariffVersion,
  REVENUE_METRO_CODES,
  TariffOverlapError,
  TariffValidationError,
  validateRevenueDatasetBatch,
  validateTariffSchedule,
  type TariffVersionDescriptor,
} from './index.js';

describe('@m360/revenue-engine — historical tariff calculations & validation', () => {
  const nmaData = generateSyntheticRevenueDataset('NMA', {
    accountCount: 10,
    includeInvalidSamples: true,
  });

  const waterVersions: TariffVersionDescriptor[] = nmaData.tariffs
    .filter((t) => t.code === 'WAT-DOM-IBT')
    .map((t) => ({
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
    }));

  it('computes exact stepped inclined-block water charges across historical financial years with zero floating-point drift', () => {
    // Resolve FY2025/26 version on 2026-06-30 (day before July 1 rollover).
    const fy26 = resolveEffectiveTariffVersion(waterVersions, '2026-06-30');
    expect(fy26?.versionNumber).toBe(1);

    // 25 kL consumption in FY2025/26:
    // Fixed basic: 92.50 (VAT 13.88 -> 106.38)
    // 0-6 kL free basic: 0.00 (VAT exempt -> 0.00)
    // 6-15 kL = 9 kL * 24.80 = 223.20 (VAT 33.48 -> 256.68)
    // 15-30 kL = 10 kL * 36.40 = 364.00 (VAT 54.60 -> 418.60)
    // >30 kL = 0 kL * 54.25 = 0.00
    // Subtotal excl VAT: 92.50 + 223.20 + 364.00 = 679.70
    // Total VAT: 13.88 + 33.48 + 54.60 = 101.96
    // Total incl VAT: 781.66
    const quoteFy26 = calculateTariffCharge({
      version: fy26!,
      asOfDate: '2026-06-30',
      consumptionUnits: '25.0000',
    });
    expect(quoteFy26.subtotalExclVatZar).toBe('679.70');
    expect(quoteFy26.totalVatZar).toBe('101.96');
    expect(quoteFy26.totalInclVatZar).toBe('781.66');
    expect(quoteFy26.lines).toHaveLength(5);
    expect(quoteFy26.lines[1]?.amountExclVatZar).toBe('0.00');
    expect(quoteFy26.lines[1]?.isVatExempt).toBe(true);
    expect(quoteFy26.lines[4]?.unitsCharged).toBe('0.0000');

    // Resolve FY2026/27 version on exact rollover date 2026-07-01 (half-open boundary).
    const fy27 = resolveEffectiveTariffVersion(waterVersions, '2026-07-01');
    expect(fy27?.versionNumber).toBe(2);

    // 35.5 kL consumption in FY2026/27 (exercises top open-ended tier):
    // Basic: 100.36 (VAT 15.05)
    // 0-6: 0.00
    // 6-15 (9 kL): 9 * 26.91 = 242.19 (VAT 36.33)
    // 15-30 (15 kL): 15 * 39.49 = 592.35 (VAT 88.85)
    // >30 (5.5 kL): 5.5 * 58.86 = 323.73 (VAT 48.56)
    // Subtotal: 1258.63, VAT: 188.79, Total: 1447.42
    const quoteFy27 = calculateTariffCharge({
      version: fy27!,
      asOfDate: '2026-07-01',
      consumptionUnits: '35.5',
    });
    expect(quoteFy27.subtotalExclVatZar).toBe('1258.63');
    expect(quoteFy27.totalVatZar).toBe('188.79');
    expect(quoteFy27.totalInclVatZar).toBe('1447.42');
    expect(quoteFy27.scheduleSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('calculates flat + demand + seasonal commercial charges and rejects missing/negative consumption', () => {
    const seasonalVersion: TariffVersionDescriptor = {
      tariffCode: 'ELEC-COM-TOU',
      tariffName: 'Commercial TOU Seasonal',
      serviceType: 'electricity',
      unitOfMeasure: 'kWh',
      versionNumber: 1,
      status: 'approved',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Basic Charge',
          rateZar: '500.000000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'flat_unit',
          label: 'High Demand Winter Energy',
          rateZar: '4.125000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
          seasonCode: 'high_demand',
        },
        {
          sortOrder: 3,
          componentKind: 'flat_unit',
          label: 'Low Demand Summer Energy',
          rateZar: '2.400000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
          seasonCode: 'low_demand',
        },
        {
          sortOrder: 4,
          componentKind: 'demand_charge',
          label: 'Peak Demand (kVA)',
          rateZar: '200.000000',
          unitOfMeasure: 'kVA',
          isVatExempt: false,
        },
      ],
    };

    const winterQuote = calculateTariffCharge({
      version: seasonalVersion,
      asOfDate: '2026-07-15',
      consumptionUnits: '1000',
      maxDemandUnits: '12.5',
      billingPeriods: 1,
      seasonCode: 'high_demand',
    });
    // Basic 500 + Winter 4125 + Demand 2500 = 7125.00; VAT 1068.75; Total 8193.75
    expect(winterQuote.lines).toHaveLength(3);
    expect(winterQuote.subtotalExclVatZar).toBe('7125.00');
    expect(winterQuote.totalVatZar).toBe('1068.75');
    expect(winterQuote.totalInclVatZar).toBe('8193.75');

    // Missing consumption must NEVER silently become 0 (Phase 4 §12).
    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-07-15',
        consumptionUnits: null,
      }),
    ).toThrow(TariffValidationError);

    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-07-15',
        consumptionUnits: '-10',
      }),
    ).toThrow(TariffValidationError);

    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-07-15',
        consumptionUnits: 'abc',
      }),
    ).toThrow(TariffValidationError);

    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-07-15',
        consumptionUnits: '100',
        maxDemandUnits: '-5',
      }),
    ).toThrow(TariffValidationError);

    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-07-15',
        consumptionUnits: '100',
        billingPeriods: 0,
      }),
    ).toThrow(TariffValidationError);

    // Date outside effective range throws TariffValidationError.
    expect(() =>
      calculateTariffCharge({
        version: seasonalVersion,
        asOfDate: '2026-06-30',
        consumptionUnits: '100',
      }),
    ).toThrow(TariffValidationError);
  });

  it('rejects invalid and overlapping tariff schedules and produces stable SHA-256 hashes', () => {
    expect(doEffectiveWindowsOverlap('2025-07-01', '2026-07-01', '2026-07-01', null)).toBe(false);
    expect(doEffectiveWindowsOverlap('2025-07-01', '2026-07-02', '2026-07-01', null)).toBe(true);

    // Overlapping active versions throw TariffOverlapError on resolution.
    expect(() =>
      resolveEffectiveTariffVersion(
        [{ ...waterVersions[0]!, effectiveTo: '2026-08-01' }, waterVersions[1]!],
        '2026-07-15',
      ),
    ).toThrow(TariffOverlapError);

    // Retired / draft versions are ignored.
    expect(
      resolveEffectiveTariffVersion([{ ...waterVersions[0]!, status: 'draft' }], '2026-01-01'),
    ).toBeNull();
    expect(resolveEffectiveTariffVersion(waterVersions, '2020-01-01')).toBeNull();

    // Schedule validator catches overlapping tiers, invalid dates, duplicate sortOrder, non-zero free basic, >100 VAT, open tier before next.
    const badSchedule = validateTariffSchedule({
      code: 'BAD-TARIFF',
      name: 'Invalid Schedule',
      serviceType: 'water',
      customerCategory: 'residential',
      unitOfMeasure: 'kL',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2026-07-01',
      vatRatePct: '150.00',
      components: [
        {
          sortOrder: 1,
          componentKind: 'free_basic_allowance',
          label: 'Bad Free Basic',
          tierMinUnits: '0',
          tierMaxUnits: '10',
          rateZar: '5.00',
          unitOfMeasure: 'kL',
          isVatExempt: true,
        },
        {
          sortOrder: 1,
          componentKind: 'stepped_tier',
          label: 'Overlapping Tier',
          tierMinUnits: '8',
          tierMaxUnits: '5',
          rateZar: '20.00',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'stepped_tier',
          label: 'Missing Min Tier',
          rateZar: '25.00',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
      ],
    });
    expect(badSchedule.valid).toBe(false);
    expect(badSchedule.issues.length).toBeGreaterThanOrEqual(4);

    // Open-ended tier preceding another tier fails validation.
    const badOpenTier = validateTariffSchedule({
      code: 'OPEN-FIRST',
      name: 'Open Tier First',
      serviceType: 'water',
      customerCategory: 'residential',
      unitOfMeasure: 'kL',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      components: [
        {
          sortOrder: 1,
          componentKind: 'stepped_tier',
          label: 'Open Tier',
          tierMinUnits: '0',
          tierMaxUnits: null,
          rateZar: '10.00',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'stepped_tier',
          label: 'Trailing Tier',
          tierMinUnits: '20',
          tierMaxUnits: '30',
          rateZar: '15.00',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
      ],
    });
    expect(badOpenTier.valid).toBe(false);

    // Malformed Zod input fails gracefully.
    expect(validateTariffSchedule({ code: 'bad' }).valid).toBe(false);

    // Canonical hash is order-independent on input component array order (sorted by sortOrder).
    const h1 = computeTariffScheduleSha256(waterVersions[0]!);
    const h2 = computeTariffScheduleSha256({
      ...waterVersions[0]!,
      components: [...waterVersions[0]!.components].reverse(),
    });
    expect(h1).toBe(h2);
  });

  it('masks account holder names deterministically per POPIA', () => {
    expect(maskAccountHolderName('SYNTHETIC RESIDENT HOLDER 0001')).toBe('SYN***0001');
    expect(maskAccountHolderName('ABCD')).toBe('****');
  });

  it('generates and validates synthetic datasets across all 8 SA metros and quarantines invalid records', () => {
    for (const metro of REVENUE_METRO_CODES) {
      const ds = generateSyntheticRevenueDataset(metro, { accountCount: 6, includeInvalidSamples: false });
      expect(ds.isSynthetic).toBe(true);
      expect(ds.accounts).toHaveLength(6);
      expect(ds.properties).toHaveLength(6);
      expect(ds.tariffs).toHaveLength(6);
      const summary = validateRevenueDatasetBatch(ds);
      expect(summary.rejectedCount).toBe(0);
      expect(summary.validCount).toBe(
        ds.accounts.length + ds.properties.length + ds.meters.length + ds.tariffs.length,
      );
    }

    const withInvalid = validateRevenueDatasetBatch(nmaData);
    expect(withInvalid.rejectedCount).toBe(3);
    expect(withInvalid.rejections.map((r) => r.entityType)).toEqual([
      'customer_account',
      'property_reference',
      'meter',
    ]);
  });
});
