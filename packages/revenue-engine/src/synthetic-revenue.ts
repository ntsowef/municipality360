import type {
  AccountPropertyRelationship,
  CustomerAccountInput,
  MeterInput,
  PropertyReferenceInput,
  TariffScheduleInput,
} from './types.js';
import { customerAccountInputSchema, meterInputSchema, propertyReferenceInputSchema } from './types.js';
import { validateTariffSchedule } from './tariff-engine.js';

export const REVENUE_METRO_CODES = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;
export type RevenueMetroCode = (typeof REVENUE_METRO_CODES)[number];

interface MetroSyntheticProfile {
  code: RevenueMetroCode;
  name: string;
  suburbs: readonly [string, string, string, string];
  wards: readonly [string, string, string, string];
  baseLat: number;
  baseLng: number;
}

/**
 * Deterministic synthetic demonstration profiles for all eight SA metropolitan municipalities (Phase 4 §19).
 * Contains ZERO real personal information (AGENTS.md C7, C8). All generated records carry `isSynthetic: true`.
 */
export const SA_METRO_REVENUE_PROFILES: Record<RevenueMetroCode, MetroSyntheticProfile> = {
  BUF: {
    code: 'BUF',
    name: 'Buffalo City',
    suburbs: ['Beacon Bay Synth', 'Mdantsane Synth', 'Vincent Synth', 'Quigney Synth'],
    wards: ['W01', 'W04', 'W11', 'W18'],
    baseLat: -33.0153,
    baseLng: 27.9116,
  },
  CPT: {
    code: 'CPT',
    name: 'City of Cape Town',
    suburbs: ['Bellville Synth', 'Claremont Synth', 'Khayelitsha Synth', 'Milnerton Synth'],
    wards: ['W02', 'W05', 'W58', 'W91'],
    baseLat: -33.9249,
    baseLng: 18.4241,
  },
  EKU: {
    code: 'EKU',
    name: 'City of Ekurhuleni',
    suburbs: ['Germiston Synth', 'Kempton Park Synth', 'Benoni Synth', 'Tembisa Synth'],
    wards: ['W07', 'W15', 'W28', 'W36'],
    baseLat: -26.1775,
    baseLng: 28.2345,
  },
  ETH: {
    code: 'ETH',
    name: 'eThekwini',
    suburbs: ['Umhlanga Synth', 'Pinetown Synth', 'Umlazi Synth', 'Berea Synth'],
    wards: ['W03', 'W18', 'W31', 'W76'],
    baseLat: -29.8587,
    baseLng: 31.0218,
  },
  JHB: {
    code: 'JHB',
    name: 'City of Johannesburg',
    suburbs: ['Sandton Synth', 'Soweto Synth', 'Randburg Synth', 'Midrand Synth'],
    wards: ['W09', 'W24', 'W73', 'W102'],
    baseLat: -26.2041,
    baseLng: 28.0473,
  },
  MAN: {
    code: 'MAN',
    name: 'Mangaung',
    suburbs: ['Universitas Synth', 'Botshabelo Synth', 'Langenhoven Synth', 'Heidedal Synth'],
    wards: ['W06', 'W14', 'W21', 'W33'],
    baseLat: -29.1183,
    baseLng: 26.2249,
  },
  NMA: {
    code: 'NMA',
    name: 'Nelson Mandela Bay',
    suburbs: ['Summerstrand Synth', 'Walmer Synth', 'New Brighton Synth', 'Uitenhage Synth'],
    wards: ['W01', 'W02', 'W14', 'W45'],
    baseLat: -33.9608,
    baseLng: 25.6022,
  },
  TSH: {
    code: 'TSH',
    name: 'City of Tshwane',
    suburbs: ['Hatfield Synth', 'Centurion Synth', 'Mamelodi Synth', 'Soshanguve Synth'],
    wards: ['W08', 'W22', 'W56', 'W82'],
    baseLat: -25.7479,
    baseLng: 28.2293,
  },
};

export interface SyntheticAccountPropertyLink {
  accountNumber: string;
  propertyKey: string;
  relationshipType: AccountPropertyRelationship;
  effectiveFrom: string;
  effectiveTo: string | null;
  isPrimary: boolean;
  isSynthetic: true;
}

export interface SyntheticRevenueDataset {
  metroCode: RevenueMetroCode;
  isSynthetic: true;
  accounts: CustomerAccountInput[];
  properties: PropertyReferenceInput[];
  links: SyntheticAccountPropertyLink[];
  meters: MeterInput[];
  tariffs: TariffScheduleInput[];
  /** Optional invalid records used to demonstrate Sprint 1 validation quarantine. */
  invalidSampleRecords: Array<{
    entityType: 'customer_account' | 'property_reference' | 'meter' | 'tariff';
    sourceRecordRef: string;
    payload: Record<string, unknown>;
    expectedReason: string;
  }>;
}

/**
 * Generates a deterministic, POPIA-safe synthetic master revenue dataset (accounts, properties, links,
 * water/electricity meters, and 2-year historical stepped tariffs) for any of the 8 SA metros.
 */
export function generateSyntheticRevenueDataset(
  metroCode: RevenueMetroCode,
  options?: { accountCount?: number; includeInvalidSamples?: boolean },
): SyntheticRevenueDataset {
  const profile = SA_METRO_REVENUE_PROFILES[metroCode];
  const accountCount = Math.max(4, Math.min(options?.accountCount ?? 12, 200));

  // Two consecutive municipal financial years (FY2025/26 and FY2026/27) per tariff code for historical testing.
  const tariffs: TariffScheduleInput[] = [
    {
      code: 'WAT-DOM-IBT',
      name: 'Domestic Water Inclined Block Tariff (Synthetic)',
      serviceType: 'water',
      customerCategory: 'residential',
      unitOfMeasure: 'kL',
      description: 'Synthetic 4-tier domestic water IBT with 0–6 kL free basic block (FY2025/26).',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2025-07-01',
      effectiveTo: '2026-07-01',
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2025-05`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Monthly Water Availability Charge',
          rateZar: '92.500000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'free_basic_allowance',
          label: 'Step 1: Free Basic Water (0–6 kL)',
          tierMinUnits: '0.0000',
          tierMaxUnits: '6.0000',
          rateZar: '0.000000',
          unitOfMeasure: 'kL',
          isVatExempt: true,
        },
        {
          sortOrder: 3,
          componentKind: 'stepped_tier',
          label: 'Step 2: 6–15 kL',
          tierMinUnits: '6.0000',
          tierMaxUnits: '15.0000',
          rateZar: '24.800000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 4,
          componentKind: 'stepped_tier',
          label: 'Step 3: 15–30 kL',
          tierMinUnits: '15.0000',
          tierMaxUnits: '30.0000',
          rateZar: '36.400000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 5,
          componentKind: 'stepped_tier',
          label: 'Step 4: > 30 kL',
          tierMinUnits: '30.0000',
          tierMaxUnits: null,
          rateZar: '54.250000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
      ],
    },
    {
      code: 'WAT-DOM-IBT',
      name: 'Domestic Water Inclined Block Tariff (Synthetic)',
      serviceType: 'water',
      customerCategory: 'residential',
      unitOfMeasure: 'kL',
      description: 'Synthetic 4-tier domestic water IBT with FY2026/27 escalation (+8.5%).',
      versionNumber: 2,
      status: 'active',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2026-05`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Monthly Water Availability Charge',
          rateZar: '100.360000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'free_basic_allowance',
          label: 'Step 1: Free Basic Water (0–6 kL)',
          tierMinUnits: '0.0000',
          tierMaxUnits: '6.0000',
          rateZar: '0.000000',
          unitOfMeasure: 'kL',
          isVatExempt: true,
        },
        {
          sortOrder: 3,
          componentKind: 'stepped_tier',
          label: 'Step 2: 6–15 kL',
          tierMinUnits: '6.0000',
          tierMaxUnits: '15.0000',
          rateZar: '26.910000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 4,
          componentKind: 'stepped_tier',
          label: 'Step 3: 15–30 kL',
          tierMinUnits: '15.0000',
          tierMaxUnits: '30.0000',
          rateZar: '39.490000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
        {
          sortOrder: 5,
          componentKind: 'stepped_tier',
          label: 'Step 4: > 30 kL',
          tierMinUnits: '30.0000',
          tierMaxUnits: null,
          rateZar: '58.860000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
      ],
    },
    {
      code: 'ELEC-DOM-IBT',
      name: 'Domestic Electricity Inclined Block Tariff (Synthetic)',
      serviceType: 'electricity',
      customerCategory: 'residential',
      unitOfMeasure: 'kWh',
      description: 'Synthetic domestic electricity IBT (FY2025/26).',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2025-07-01',
      effectiveTo: '2026-07-01',
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2025-06`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Monthly Service & Network Basic Charge',
          rateZar: '245.000000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'stepped_tier',
          label: 'Block 1: 0–350 kWh',
          tierMinUnits: '0.0000',
          tierMaxUnits: '350.0000',
          rateZar: '2.580000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
        {
          sortOrder: 3,
          componentKind: 'stepped_tier',
          label: 'Block 2: 350–600 kWh',
          tierMinUnits: '350.0000',
          tierMaxUnits: '600.0000',
          rateZar: '3.240000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
        {
          sortOrder: 4,
          componentKind: 'stepped_tier',
          label: 'Block 3: > 600 kWh',
          tierMinUnits: '600.0000',
          tierMaxUnits: null,
          rateZar: '3.980000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
      ],
    },
    {
      code: 'ELEC-DOM-IBT',
      name: 'Domestic Electricity Inclined Block Tariff (Synthetic)',
      serviceType: 'electricity',
      customerCategory: 'residential',
      unitOfMeasure: 'kWh',
      description: 'Synthetic domestic electricity IBT (FY2026/27 +11.3% NERSA guideline proxy).',
      versionNumber: 2,
      status: 'active',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2026-06`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Monthly Service & Network Basic Charge',
          rateZar: '272.690000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'stepped_tier',
          label: 'Block 1: 0–350 kWh',
          tierMinUnits: '0.0000',
          tierMaxUnits: '350.0000',
          rateZar: '2.871500',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
        {
          sortOrder: 3,
          componentKind: 'stepped_tier',
          label: 'Block 2: 350–600 kWh',
          tierMinUnits: '350.0000',
          tierMaxUnits: '600.0000',
          rateZar: '3.606100',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
        {
          sortOrder: 4,
          componentKind: 'stepped_tier',
          label: 'Block 3: > 600 kWh',
          tierMinUnits: '600.0000',
          tierMaxUnits: null,
          rateZar: '4.429700',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
      ],
    },
    {
      code: 'ELEC-COM-DEM',
      name: 'Commercial Electricity Flat + Demand Tariff (Synthetic)',
      serviceType: 'electricity',
      customerCategory: 'commercial',
      unitOfMeasure: 'kWh',
      description: 'Synthetic commercial energy + kVA demand schedule (FY2026/27).',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2025-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2026-07`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Commercial Network Basic Charge',
          rateZar: '1150.000000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'flat_unit',
          label: 'Commercial Active Energy',
          rateZar: '2.950000',
          unitOfMeasure: 'kWh',
          isVatExempt: false,
        },
        {
          sortOrder: 3,
          componentKind: 'demand_charge',
          label: 'Maximum Demand Charge (kVA)',
          rateZar: '218.500000',
          unitOfMeasure: 'kVA',
          isVatExempt: false,
        },
      ],
    },
    {
      code: 'WAT-COM-FLAT',
      name: 'Commercial & Industrial Water Flat Tariff (Synthetic)',
      serviceType: 'water',
      customerCategory: 'commercial',
      unitOfMeasure: 'kL',
      description: 'Synthetic commercial flat water charge (FY2026/27).',
      versionNumber: 1,
      status: 'active',
      effectiveFrom: '2025-07-01',
      effectiveTo: null,
      vatRatePct: '15.00',
      councilResolutionRef: `${metroCode}-SYNTH-CR-2026-08`,
      isSynthetic: true,
      components: [
        {
          sortOrder: 1,
          componentKind: 'fixed_basic',
          label: 'Commercial Water Connection Charge',
          rateZar: '340.000000',
          unitOfMeasure: 'month',
          isVatExempt: false,
        },
        {
          sortOrder: 2,
          componentKind: 'flat_unit',
          label: 'Commercial Water Volume Charge',
          rateZar: '41.800000',
          unitOfMeasure: 'kL',
          isVatExempt: false,
        },
      ],
    },
  ];

  const accounts: CustomerAccountInput[] = [];
  const properties: PropertyReferenceInput[] = [];
  const links: SyntheticAccountPropertyLink[] = [];
  const meters: MeterInput[] = [];

  for (let i = 1; i <= accountCount; i += 1) {
    const seq = String(i).padStart(4, '0');
    const suburbIdx = (i - 1) % profile.suburbs.length;
    const suburb = profile.suburbs[suburbIdx] ?? profile.suburbs[0];
    const wardCode = profile.wards[suburbIdx] ?? profile.wards[0];
    const isCommercial = i % 4 === 0;
    const isIndigent = !isCommercial && i % 5 === 0;

    const accountNumber = `SYNTH-ACC-${metroCode}-${seq}`;
    const propertyKey = `SG21-${metroCode}-ERF-${1000 + i}`;

    accounts.push({
      accountNumber,
      accountHolderName: isCommercial
        ? `SYNTHETIC COMMERCIAL ENTITY ${seq}`
        : isIndigent
          ? `SYNTHETIC INDIGENT HOUSEHOLD ${seq}`
          : `SYNTHETIC RESIDENT HOLDER ${seq}`,
      accountHolderType: isCommercial ? 'commercial' : isIndigent ? 'indigent_household' : 'residential',
      status: i === accountCount ? 'suspended' : 'active',
      wardCode,
      creditControlStatus: i % 7 === 0 ? 'arrears_review' : 'current',
      isIndigentFlagged: isIndigent,
      effectiveFrom: '2025-07-01',
      effectiveTo: null,
      sourceRecordRef: `billing:${metroCode}:acc:${seq}`,
      isSynthetic: true,
    });

    properties.push({
      propertyKey,
      erfNumber: `ERF-${1000 + i}`,
      portionNumber: i % 3 === 0 ? `PTN-${(i % 4) + 1}` : null,
      suburb,
      wardCode,
      propertyCategory: isCommercial ? 'business_commercial' : 'residential',
      marketValuationZar: isCommercial
        ? (3_500_000 + i * 125_000).toFixed(2)
        : (850_000 + i * 45_000).toFixed(2),
      valuationEffectiveDate: '2025-07-01',
      extentSqm: isCommercial ? (1_250 + i * 25).toFixed(2) : (420 + i * 15).toFixed(2),
      latitude: Number((profile.baseLat + (i % 9) * 0.0045).toFixed(6)),
      longitude: Number((profile.baseLng + (i % 7) * 0.0045).toFixed(6)),
      effectiveFrom: '2025-07-01',
      effectiveTo: null,
      sourceRecordRef: `valroll:${metroCode}:prop:${seq}`,
      isSynthetic: true,
    });

    // Leave the final synthetic account intentionally unlinked to a property to exercise hygiene indicators.
    if (i < accountCount) {
      links.push({
        accountNumber,
        propertyKey,
        relationshipType: isCommercial ? 'tenant' : 'owner',
        effectiveFrom: '2025-07-01',
        effectiveTo: null,
        isPrimary: true,
        isSynthetic: true,
      });
    }

    // Water meter (leave the final synthetic account without a water meter to surface unlinked/unmetered indicators).
    if (i < accountCount) {
      meters.push({
        meterNumber: `SYNTH-MTR-W-${metroCode}-${seq}`,
        serviceType: 'water',
        meterKind: isCommercial ? 'smart_ami' : 'conventional',
        status: i === accountCount - 1 ? 'faulty' : 'active',
        accountNumber,
        propertyKey,
        tariffCode: isCommercial ? 'WAT-COM-FLAT' : 'WAT-DOM-IBT',
        unitOfMeasure: 'kL',
        multiplier: '1.0000',
        installedAt: '2024-06-15T08:00:00Z',
        decommissionedAt: null,
        sourceRecordRef: `ami:${metroCode}:water:${seq}`,
        isSynthetic: true,
      });
    }

    // Electricity meter (conventional/prepaid/bulk).
    meters.push({
      meterNumber: `SYNTH-MTR-E-${metroCode}-${seq}`,
      serviceType: 'electricity',
      meterKind: isCommercial ? 'smart_ami' : i % 2 === 0 ? 'prepaid' : 'conventional',
      status: 'active',
      // Deliberately leave one meter unlinked to an account to demonstrate Sprint 1 master data hygiene.
      accountNumber: i === 2 ? null : accountNumber,
      propertyKey,
      tariffCode: isCommercial ? 'ELEC-COM-DEM' : 'ELEC-DOM-IBT',
      unitOfMeasure: 'kWh',
      multiplier: isCommercial ? '10.0000' : '1.0000',
      installedAt: '2024-06-15T08:00:00Z',
      decommissionedAt: null,
      sourceRecordRef: `ami:${metroCode}:elec:${seq}`,
      isSynthetic: true,
    });
  }

  const invalidSampleRecords: SyntheticRevenueDataset['invalidSampleRecords'] = options?.includeInvalidSamples
    ? [
        {
          entityType: 'customer_account',
          sourceRecordRef: `billing:${metroCode}:bad-acc-1`,
          payload: {
            accountNumber: 'X',
            accountHolderName: 'A',
            accountHolderType: 'residential',
            effectiveFrom: '2026-07-01',
            effectiveTo: '2025-07-01',
            isSynthetic: true,
          },
          expectedReason: 'Account number too short and effectiveTo precedes effectiveFrom.',
        },
        {
          entityType: 'property_reference',
          sourceRecordRef: `valroll:${metroCode}:bad-prop-1`,
          payload: {
            propertyKey: `SG21-${metroCode}-BAD-1`,
            erfNumber: 'ERF-BAD',
            propertyCategory: 'residential',
            marketValuationZar: '-50000.00',
            effectiveFrom: '2026-07-01',
            isSynthetic: true,
          },
          expectedReason: 'Negative marketValuationZar rejected.',
        },
        {
          entityType: 'meter',
          sourceRecordRef: `ami:${metroCode}:bad-mtr-1`,
          payload: {
            meterNumber: `SYNTH-MTR-BAD-${metroCode}`,
            serviceType: 'water',
            meterKind: 'conventional',
            unitOfMeasure: 'kL',
            multiplier: '0.0000',
            isSynthetic: true,
          },
          expectedReason: 'Zero meter multiplier rejected.',
        },
      ]
    : [];

  return {
    metroCode,
    isSynthetic: true,
    accounts,
    properties,
    links,
    meters,
    tariffs,
    invalidSampleRecords,
  };
}

export interface ValidationBatchSummary {
  totalChecked: number;
  validCount: number;
  rejectedCount: number;
  rejections: Array<{
    entityType: string;
    sourceRecordRef: string;
    issues: string[];
  }>;
}

/**
 * Validates every entity in a synthetic/staged revenue dataset before database ingestion.
 */
export function validateRevenueDatasetBatch(dataset: SyntheticRevenueDataset): ValidationBatchSummary {
  const rejections: ValidationBatchSummary['rejections'] = [];
  let validCount = 0;

  for (const acc of dataset.accounts) {
    const res = customerAccountInputSchema.safeParse(acc);
    if (res.success) validCount += 1;
    else
      rejections.push({
        entityType: 'customer_account',
        sourceRecordRef: acc.sourceRecordRef ?? acc.accountNumber,
        issues: res.error.issues.map((i) => i.message),
      });
  }
  for (const prop of dataset.properties) {
    const res = propertyReferenceInputSchema.safeParse(prop);
    if (res.success) validCount += 1;
    else
      rejections.push({
        entityType: 'property_reference',
        sourceRecordRef: prop.sourceRecordRef ?? prop.propertyKey,
        issues: res.error.issues.map((i) => i.message),
      });
  }
  for (const mtr of dataset.meters) {
    const res = meterInputSchema.safeParse(mtr);
    if (res.success) validCount += 1;
    else
      rejections.push({
        entityType: 'meter',
        sourceRecordRef: mtr.sourceRecordRef ?? mtr.meterNumber,
        issues: res.error.issues.map((i) => i.message),
      });
  }
  for (const tariff of dataset.tariffs) {
    const res = validateTariffSchedule(tariff);
    if (res.valid) validCount += 1;
    else
      rejections.push({
        entityType: 'tariff',
        sourceRecordRef: `${tariff.code}@v${tariff.versionNumber}`,
        issues: res.issues,
      });
  }
  for (const bad of dataset.invalidSampleRecords) {
    if (bad.entityType === 'customer_account') {
      const res = customerAccountInputSchema.safeParse(bad.payload);
      if (res.success) validCount += 1;
      else
        rejections.push({
          entityType: bad.entityType,
          sourceRecordRef: bad.sourceRecordRef,
          issues: res.error.issues.map((i) => i.message),
        });
    } else if (bad.entityType === 'property_reference') {
      const res = propertyReferenceInputSchema.safeParse(bad.payload);
      if (res.success) validCount += 1;
      else
        rejections.push({
          entityType: bad.entityType,
          sourceRecordRef: bad.sourceRecordRef,
          issues: res.error.issues.map((i) => i.message),
        });
    } else if (bad.entityType === 'meter') {
      const res = meterInputSchema.safeParse(bad.payload);
      if (res.success) validCount += 1;
      else
        rejections.push({
          entityType: bad.entityType,
          sourceRecordRef: bad.sourceRecordRef,
          issues: res.error.issues.map((i) => i.message),
        });
    } else {
      const res = validateTariffSchedule(bad.payload);
      if (res.valid) validCount += 1;
      else
        rejections.push({
          entityType: bad.entityType,
          sourceRecordRef: bad.sourceRecordRef,
          issues: res.issues,
        });
    }
  }

  return {
    totalChecked: validCount + rejections.length,
    validCount,
    rejectedCount: rejections.length,
    rejections,
  };
}
