import { MunicipalCategory, type MfaFactStageRow, type UpsertMunicipalityCatalogueRow } from '@m360/database';
import Decimal from 'decimal.js';

import { isV1MfaCube } from '../adapters/public-mfa.client.js';

const AGED_DEBTOR_MEASURES = [
  'total_amount',
  'l30_amount',
  'l60_amount',
  'l90_amount',
  'l120_amount',
  'l150_amount',
  'l180_amount',
  'l1_amount',
  'g1_amount',
  'bad_amount',
  'badi_amount',
] as const;

const AGED_CREDITOR_MEASURES = [
  'total_amount',
  'l30_amount',
  'l60_amount',
  'l90_amount',
  'l120_amount',
  'l150_amount',
  'l180_amount',
  'l1_amount',
  'g1_amount',
] as const;

function strField(row: Record<string, unknown>, key: string, fallback = ''): string {
  const v = row[key];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

function intField(row: Record<string, unknown>, key: string): number | null {
  const v = row[key];
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10);
  return null;
}

/**
 * Exact decimal conversion via decimal.js (never floats, ADR-0018).
 * Preserves null in Silver; documented zero-fill happens only in Gold (MFA-4).
 */
export function toSilverDecimal(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  try {
    const d = new Decimal(raw);
    if (!d.isFinite()) return null;
    return d.toFixed(2);
  } catch {
    return null;
  }
}

function normalizeRfs(raw: unknown): 'line_item' | 'subtotal' | 'heading' | 'unknown' {
  if (raw === 'line_item' || raw === 'subtotal' || raw === 'heading') return raw;
  return 'unknown';
}

export function measuresForCube(cube: string): readonly string[] {
  if (cube === 'aged_debtor_v2' || cube === 'aged_debtor') return AGED_DEBTOR_MEASURES;
  if (cube === 'aged_creditor_v2' || cube === 'aged_creditor') return AGED_CREDITOR_MEASURES;
  return ['amount'];
}

export interface QuarantinedRow {
  rowRef: string;
  reasonCode: string;
  reasonDetail: string;
  rawPayload: Record<string, unknown>;
}

export interface NormalisePageResult {
  stageRows: MfaFactStageRow[];
  quarantinedCount: number;
  rejectedRecords: QuarantinedRow[];
}

function isMalformedDecimal(raw: unknown): boolean {
  if (raw === null || raw === undefined || raw === '') return false;
  return toSilverDecimal(raw) === null;
}

/**
 * Normalises a raw Municipal Finance API `/facts` page into long-format `MfaFactStageRow`s
 * while enforcing Q3 (`isComparativeRestatement` for FY < 2020 in v2 cubes), null preservation (MFA-4),
 * and structured quarantine capture for malformed rows.
 */
export function normaliseMfaFactsPage(
  cube: string,
  rawRows: readonly Record<string, unknown>[],
  rowRefPrefix = 'row',
): NormalisePageResult {
  const stageRows: MfaFactStageRow[] = [];
  const rejectedRecords: QuarantinedRow[] = [];
  const measures = measuresForCube(cube);
  const v1 = isV1MfaCube(cube);

  for (let idx = 0; idx < rawRows.length; idx += 1) {
    const row = rawRows[idx];
    if (!row) continue;
    const rowRef = `${rowRefPrefix}:${idx + 1}`;
    const demarcationCode = strField(row, 'demarcation.code').toUpperCase();
    const financialYearEnd = intField(row, 'financial_year_end.year');
    if (!demarcationCode || financialYearEnd === null || financialYearEnd < 2005 || financialYearEnd > 2100) {
      rejectedRecords.push({
        rowRef,
        reasonCode: !demarcationCode ? 'MISSING_DEMARCATION_CODE' : 'INVALID_FINANCIAL_YEAR',
        reasonDetail: !demarcationCode
          ? 'Missing required demarcation.code identifier.'
          : `Invalid financial_year_end.year value "${strField(row, 'financial_year_end.year')}".`,
        rawPayload: row,
      });
      continue;
    }

    const badMeasure = measures.find((m) => isMalformedDecimal(row[m]));
    if (badMeasure) {
      rejectedRecords.push({
        rowRef,
        reasonCode: 'INVALID_DECIMAL_VALUE',
        reasonDetail: `Non-numeric value "${strField(row, badMeasure)}" in measure "${badMeasure}".`,
        rawPayload: row,
      });
      continue;
    }

    const periodLengthRaw = strField(row, 'period_length.length', 'year').toLowerCase();
    const periodLength: 'month' | 'year' = periodLengthRaw === 'month' ? 'month' : 'year';
    const financialPeriod = intField(row, 'financial_period.period') ?? financialYearEnd;
    const amountType = strField(row, 'amount_type.code', cube === 'uifwexp' ? 'AUDA' : 'ACT').toUpperCase();
    const itemCode = strField(row, 'item.code');
    const functionCode = strField(row, 'function.code');

    let extraDimCode = '';
    if (cube === 'capital_v2' || cube === 'capital') {
      extraDimCode = strField(row, 'capital_type.code');
    } else if (cube === 'grants_v2' || cube === 'conditional_grants') {
      extraDimCode = strField(row, 'grant.code');
    } else if (cube === 'aged_debtor_v2' || cube === 'aged_debtor') {
      extraDimCode = strField(row, 'customer_group.code');
    }

    // Q3: prior-year comparatives (< FY2020) appearing inside v2 cubes are flagged.
    const isComparativeRestatement = !v1 && cube !== 'uifwexp' && financialYearEnd < 2020;
    const returnFormStructure = normalizeRfs(row['item.return_form_structure']);

    for (const measure of measures) {
      stageRows.push({
        cube,
        demarcationCode,
        financialYearEnd,
        periodLength,
        financialPeriod,
        amountType,
        itemCode,
        functionCode,
        extraDimCode,
        measure,
        value: toSilverDecimal(row[measure]),
        returnFormStructure,
        isComparativeRestatement,
      });
    }
  }

  return { stageRows, quarantinedCount: rejectedRecords.length, rejectedRecords };
}

/**
 * Maps rows from the `municipalities` cube into `reference.municipality` catalogue entries.
 * Explicitly maps the API's quirky `area` measure to `population` (MUNICIPAL_FINANCE_API §4.3, MFA-3).
 */
export function normaliseMunicipalitiesCatalogue(
  rows: readonly Record<string, unknown>[],
  sourceUrl: string,
  retrievedAt: Date,
  disestablishedCodes: ReadonlySet<string>,
): UpsertMunicipalityCatalogueRow[] {
  const result: UpsertMunicipalityCatalogueRow[] = [];
  for (const row of rows) {
    const code = strField(row, 'municipality.demarcation_code').toUpperCase();
    const name = strField(row, 'municipality.name');
    const longName = strField(row, 'municipality.long_name') || name;
    const catRaw = strField(row, 'municipality.category').toUpperCase();
    const provinceCode = strField(row, 'municipality.province_code').toUpperCase();
    const provinceName = strField(row, 'municipality.province_name');
    if (!code || !name || !provinceCode || !['A', 'B', 'C'].includes(catRaw)) {
      continue;
    }
    const miifRaw = strField(row, 'municipality.miif_category');
    const popRaw = row['area'];
    const population =
      typeof popRaw === 'number' && Number.isFinite(popRaw) && popRaw >= 0 ? Math.round(popRaw) : null;

    result.push({
      demarcationCode: code,
      name,
      longName,
      category: catRaw as MunicipalCategory,
      miifCategory: miifRaw || (catRaw === 'A' ? 'A' : null),
      provinceCode,
      provinceName: provinceName || provinceCode,
      population,
      isDisestablished: disestablishedCodes.has(code),
      sourceUrl,
      sourceRetrievedAt: retrievedAt,
    });
  }
  return result;
}
