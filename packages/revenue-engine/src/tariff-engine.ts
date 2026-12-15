import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';

import type {
  TariffComponentInput,
  TariffComponentKind,
  TariffVersionStatus,
  UtilityServiceType,
} from './types.js';
import { tariffScheduleInputSchema } from './types.js';

export class TariffValidationError extends Error {
  constructor(
    message: string,
    public readonly issues: readonly string[],
  ) {
    super(message);
    this.name = 'TariffValidationError';
  }
}

export class TariffOverlapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TariffOverlapError';
  }
}

export interface TariffVersionDescriptor {
  id?: string;
  tariffCode: string;
  tariffName: string;
  serviceType: UtilityServiceType;
  unitOfMeasure: string;
  versionNumber: number;
  status: TariffVersionStatus;
  effectiveFrom: string; // YYYY-MM-DD (inclusive)
  effectiveTo: string | null; // YYYY-MM-DD (exclusive) or null (open-ended)
  vatRatePct: string;
  councilResolutionRef?: string | null;
  scheduleSha256?: string;
  components: readonly TariffComponentInput[];
}

export interface TariffCalculationRequest {
  version: TariffVersionDescriptor;
  asOfDate: string; // YYYY-MM-DD
  consumptionUnits: string | null | undefined;
  maxDemandUnits?: string | null;
  billingPeriods?: number;
  seasonCode?: string | null;
}

export interface TariffCalculationLine {
  sortOrder: number;
  componentKind: TariffComponentKind;
  label: string;
  unitsCharged: string;
  rateZar: string;
  isVatExempt: boolean;
  amountExclVatZar: string;
  vatAmountZar: string;
  amountInclVatZar: string;
}

export interface TariffCalculationResult {
  tariffCode: string;
  tariffName: string;
  serviceType: UtilityServiceType;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  scheduleSha256: string;
  asOfDate: string;
  consumptionUnits: string;
  unitOfMeasure: string;
  vatRatePct: string;
  lines: TariffCalculationLine[];
  subtotalExclVatZar: string;
  totalVatZar: string;
  totalInclVatZar: string;
}

const HUNDRED = new Decimal(100);
const ZERO = new Decimal(0);

function roundMoney(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Deterministic SHA-256 fingerprint of a tariff version's effective dates, VAT rate, and ordered components. */
export function computeTariffScheduleSha256(version: {
  tariffCode: string;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  vatRatePct: string;
  components: readonly TariffComponentInput[];
}): string {
  const canonicalPayload = {
    tariffCode: version.tariffCode,
    versionNumber: version.versionNumber,
    effectiveFrom: version.effectiveFrom,
    effectiveTo: version.effectiveTo ?? null,
    vatRatePct: new Decimal(version.vatRatePct).toFixed(2),
    components: [...version.components]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({
        sortOrder: c.sortOrder,
        componentKind: c.componentKind,
        label: c.label.trim(),
        tierMinUnits: c.tierMinUnits != null ? new Decimal(c.tierMinUnits).toFixed(4) : null,
        tierMaxUnits: c.tierMaxUnits != null ? new Decimal(c.tierMaxUnits).toFixed(4) : null,
        rateZar: new Decimal(c.rateZar).toFixed(6),
        unitOfMeasure: c.unitOfMeasure.trim(),
        isVatExempt: c.isVatExempt,
        seasonCode: c.seasonCode?.trim() ?? null,
      })),
  };
  return createHash('sha256').update(JSON.stringify(canonicalPayload)).digest('hex');
}

/**
 * Validates a tariff schedule and its stepped tier boundaries without using floating-point arithmetic.
 */
export function validateTariffSchedule(input: unknown): {
  valid: boolean;
  issues: string[];
  scheduleSha256?: string;
} {
  const parsed = tariffScheduleInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }

  const data = parsed.data;
  const issues: string[] = [];

  if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
    issues.push('effectiveTo must be strictly later than effectiveFrom (half-open interval [from, to)).');
  }

  const vat = new Decimal(data.vatRatePct);
  if (vat.lt(ZERO) || vat.gt(HUNDRED)) {
    issues.push('vatRatePct must be between 0.00 and 100.00.');
  }

  const sortOrders = new Set<number>();
  const tieredBySeason = new Map<string, TariffComponentInput[]>();

  for (const comp of data.components) {
    if (sortOrders.has(comp.sortOrder)) {
      issues.push(`Duplicate component sortOrder: ${comp.sortOrder}.`);
    }
    sortOrders.add(comp.sortOrder);

    const rate = new Decimal(comp.rateZar);
    if (rate.lt(ZERO)) {
      issues.push(`Component "${comp.label}" rateZar cannot be negative.`);
    }

    if (comp.componentKind === 'free_basic_allowance' && !rate.eq(ZERO)) {
      issues.push(`Free basic allowance component "${comp.label}" must have rateZar = 0.`);
    }

    if (comp.componentKind === 'stepped_tier' || comp.componentKind === 'free_basic_allowance') {
      if (comp.tierMinUnits == null) {
        issues.push(`Tiered component "${comp.label}" requires tierMinUnits.`);
      } else {
        const minU = new Decimal(comp.tierMinUnits);
        if (minU.lt(ZERO)) {
          issues.push(`Tiered component "${comp.label}" tierMinUnits cannot be negative.`);
        }
        if (comp.tierMaxUnits != null) {
          const maxU = new Decimal(comp.tierMaxUnits);
          if (maxU.lte(minU)) {
            issues.push(`Tiered component "${comp.label}" tierMaxUnits must exceed tierMinUnits.`);
          }
        }
      }
      const seasonKey = comp.seasonCode?.trim() || '__all__';
      const list = tieredBySeason.get(seasonKey) ?? [];
      list.push(comp);
      tieredBySeason.set(seasonKey, list);
    }
  }

  // Ensure stepped tiers in each season do not overlap and open-ended tier appears only last.
  for (const [seasonKey, tiers] of tieredBySeason.entries()) {
    const validTiers = tiers.filter((t) => t.tierMinUnits != null);
    validTiers.sort((a, b) => new Decimal(a.tierMinUnits ?? '0').cmp(new Decimal(b.tierMinUnits ?? '0')));

    for (let i = 0; i < validTiers.length - 1; i += 1) {
      const current = validTiers[i];
      const next = validTiers[i + 1];
      if (!current || !next) continue;
      if (current.tierMaxUnits == null) {
        issues.push(
          `Season "${seasonKey}": open-ended tier "${current.label}" cannot precede tier "${next.label}".`,
        );
        continue;
      }
      const currMax = new Decimal(current.tierMaxUnits);
      const nextMin = new Decimal(next.tierMinUnits ?? '0');
      if (nextMin.lt(currMax)) {
        issues.push(
          `Season "${seasonKey}": overlapping tiers "${current.label}" (max ${currMax.toFixed()}) and "${next.label}" (min ${nextMin.toFixed()}).`,
        );
      }
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  return {
    valid: true,
    issues: [],
    scheduleSha256: computeTariffScheduleSha256({
      tariffCode: data.code,
      versionNumber: data.versionNumber,
      effectiveFrom: data.effectiveFrom,
      effectiveTo: data.effectiveTo ?? null,
      vatRatePct: data.vatRatePct,
      components: data.components,
    }),
  };
}

/**
 * Checks whether two half-open calendar intervals [fromA, toA) and [fromB, toB) overlap.
 */
export function doEffectiveWindowsOverlap(
  fromA: string,
  toA: string | null,
  fromB: string,
  toB: string | null,
): boolean {
  const aStartsBeforeBEnds = toB === null || fromA < toB;
  const bStartsBeforeAEnds = toA === null || fromB < toA;
  return aStartsBeforeBEnds && bStartsBeforeAEnds;
}

/**
 * Resolves the unique effective approved/active tariff version covering `asOfDate` ([effectiveFrom, effectiveTo)).
 * Throws `TariffOverlapError` if two approved/active versions overlap on `asOfDate`.
 */
export function resolveEffectiveTariffVersion(
  versions: readonly TariffVersionDescriptor[],
  asOfDate: string,
): TariffVersionDescriptor | null {
  const matching = versions.filter((v) => {
    if (v.status !== 'active' && v.status !== 'approved') {
      return false;
    }
    if (asOfDate < v.effectiveFrom) {
      return false;
    }
    if (v.effectiveTo !== null && asOfDate >= v.effectiveTo) {
      return false;
    }
    return true;
  });

  if (matching.length > 1) {
    throw new TariffOverlapError(
      `Multiple active/approved tariff versions cover ${asOfDate} for tariff ${matching[0]?.tariffCode ?? 'unknown'}.`,
    );
  }
  return matching[0] ?? null;
}

/**
 * Computes an exact South African Rand (ZAR) municipal tariff charge using `decimal.js`.
 * Never uses floating-point math and never silently converts missing/null consumption into zero.
 */
export function calculateTariffCharge(request: TariffCalculationRequest): TariffCalculationResult {
  const { version, asOfDate, consumptionUnits, maxDemandUnits, seasonCode } = request;
  const billingPeriods = request.billingPeriods ?? 1;

  if (consumptionUnits === null || consumptionUnits === undefined || consumptionUnits.trim() === '') {
    throw new TariffValidationError('Missing consumption units: cannot treat missing value as zero.', [
      'consumptionUnits is required and must be a non-negative decimal string.',
    ]);
  }
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(consumptionUnits.trim())) {
    throw new TariffValidationError('Invalid consumptionUnits format.', [
      'consumptionUnits must be a decimal string.',
    ]);
  }
  const consumption = new Decimal(consumptionUnits.trim());
  if (consumption.lt(ZERO)) {
    throw new TariffValidationError('Consumption units cannot be negative.', [
      'consumptionUnits must be >= 0.',
    ]);
  }
  if (!Number.isInteger(billingPeriods) || billingPeriods < 1 || billingPeriods > 36) {
    throw new TariffValidationError('Invalid billingPeriods count.', [
      'billingPeriods must be an integer between 1 and 36.',
    ]);
  }

  if (asOfDate < version.effectiveFrom || (version.effectiveTo !== null && asOfDate >= version.effectiveTo)) {
    throw new TariffValidationError(
      `Tariff ${version.tariffCode} v${version.versionNumber} is not effective on ${asOfDate}.`,
      [`Effective window is [${version.effectiveFrom}, ${version.effectiveTo ?? 'open'}).`],
    );
  }

  const vatRate = new Decimal(version.vatRatePct);
  const demand =
    maxDemandUnits != null && maxDemandUnits.trim() !== '' ? new Decimal(maxDemandUnits.trim()) : ZERO;
  if (demand.lt(ZERO)) {
    throw new TariffValidationError('Maximum demand units cannot be negative.', [
      'maxDemandUnits must be >= 0.',
    ]);
  }

  const orderedComponents = [...version.components].sort((a, b) => a.sortOrder - b.sortOrder);
  const lines: TariffCalculationLine[] = [];
  let subtotalExclVat = ZERO;
  let totalVat = ZERO;

  for (const comp of orderedComponents) {
    if (comp.seasonCode && comp.seasonCode.trim() !== '') {
      if (!seasonCode || comp.seasonCode.trim() !== seasonCode.trim()) {
        continue;
      }
    }

    const rate = new Decimal(comp.rateZar);
    let unitsCharged = ZERO;

    switch (comp.componentKind) {
      case 'fixed_basic': {
        unitsCharged = new Decimal(billingPeriods);
        break;
      }
      case 'flat_unit': {
        unitsCharged = consumption;
        break;
      }
      case 'demand_charge': {
        unitsCharged = demand;
        break;
      }
      case 'free_basic_allowance':
      case 'stepped_tier': {
        const tierMin = new Decimal(comp.tierMinUnits ?? '0');
        if (consumption.gt(tierMin)) {
          const upperBound =
            comp.tierMaxUnits != null
              ? Decimal.min(consumption, new Decimal(comp.tierMaxUnits))
              : consumption;
          const delta = upperBound.minus(tierMin);
          if (delta.gt(ZERO)) {
            unitsCharged = delta;
          }
        }
        break;
      }
    }

    const amountExclVat =
      comp.componentKind === 'free_basic_allowance' ? ZERO : roundMoney(unitsCharged.times(rate));
    const vatAmount = comp.isVatExempt ? ZERO : roundMoney(amountExclVat.times(vatRate).dividedBy(HUNDRED));
    const amountInclVat = amountExclVat.plus(vatAmount);

    subtotalExclVat = subtotalExclVat.plus(amountExclVat);
    totalVat = totalVat.plus(vatAmount);

    lines.push({
      sortOrder: comp.sortOrder,
      componentKind: comp.componentKind,
      label: comp.label,
      unitsCharged: unitsCharged.toFixed(4),
      rateZar: rate.toFixed(6),
      isVatExempt: comp.isVatExempt,
      amountExclVatZar: amountExclVat.toFixed(2),
      vatAmountZar: vatAmount.toFixed(2),
      amountInclVatZar: amountInclVat.toFixed(2),
    });
  }

  const totalInclVat = subtotalExclVat.plus(totalVat);
  const scheduleSha256 =
    version.scheduleSha256 ??
    computeTariffScheduleSha256({
      tariffCode: version.tariffCode,
      versionNumber: version.versionNumber,
      effectiveFrom: version.effectiveFrom,
      effectiveTo: version.effectiveTo,
      vatRatePct: version.vatRatePct,
      components: version.components,
    });

  return {
    tariffCode: version.tariffCode,
    tariffName: version.tariffName,
    serviceType: version.serviceType,
    versionNumber: version.versionNumber,
    effectiveFrom: version.effectiveFrom,
    effectiveTo: version.effectiveTo,
    scheduleSha256,
    asOfDate,
    consumptionUnits: consumption.toFixed(4),
    unitOfMeasure: version.unitOfMeasure,
    vatRatePct: vatRate.toFixed(2),
    lines,
    subtotalExclVatZar: subtotalExclVat.toFixed(2),
    totalVatZar: totalVat.toFixed(2),
    totalInclVatZar: totalInclVat.toFixed(2),
  };
}
