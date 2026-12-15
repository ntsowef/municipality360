import type { PlatformClient } from './client.js';
import { FinancialPeriodLength } from './generated/prisma/enums.js';

export interface FinancialPeriodSeedRow {
  financialYearEnd: number;
  periodLength: FinancialPeriodLength;
  financialPeriod: number;
  periodLabel: string;
  startDate: Date;
  endDate: Date;
  quarterNumber: number | null;
  isAnnual: boolean;
  isAuditAdjustment: boolean;
}

const SA_FY_MONTHS: readonly {
  period: number;
  calMonth: number;
  prevYear: boolean;
  short: string;
  q: number;
}[] = [
  { period: 1, calMonth: 7, prevYear: true, short: 'Jul', q: 1 },
  { period: 2, calMonth: 8, prevYear: true, short: 'Aug', q: 1 },
  { period: 3, calMonth: 9, prevYear: true, short: 'Sep', q: 1 },
  { period: 4, calMonth: 10, prevYear: true, short: 'Oct', q: 2 },
  { period: 5, calMonth: 11, prevYear: true, short: 'Nov', q: 2 },
  { period: 6, calMonth: 12, prevYear: true, short: 'Dec', q: 2 },
  { period: 7, calMonth: 1, prevYear: false, short: 'Jan', q: 3 },
  { period: 8, calMonth: 2, prevYear: false, short: 'Feb', q: 3 },
  { period: 9, calMonth: 3, prevYear: false, short: 'Mar', q: 3 },
  { period: 10, calMonth: 4, prevYear: false, short: 'Apr', q: 4 },
  { period: 11, calMonth: 5, prevYear: false, short: 'May', q: 4 },
  { period: 12, calMonth: 6, prevYear: false, short: 'Jun', q: 4 },
];

function utcDate(year: number, month1Based: number, day: number): Date {
  return new Date(Date.UTC(year, month1Based - 1, day));
}

function lastDayOfMonth(year: number, month1Based: number): Date {
  return new Date(Date.UTC(year, month1Based, 0));
}

/**
 * Generates conformed South African municipal financial calendar entries (1 July -> 30 June)
 * for FY{fromYear}..FY{toYear}: annual, 12 monthly, 4 quarterly, and 2 audit adjustment periods (13/14).
 */
export function buildSaFinancialPeriods(fromYear = 2020, toYear = 2027): FinancialPeriodSeedRow[] {
  const rows: FinancialPeriodSeedRow[] = [];
  for (let fy = fromYear; fy <= toYear; fy += 1) {
    const startYear = fy - 1;
    const fyCode = `FY${startYear}/${String(fy).slice(-2)}`;

    // Annual total
    rows.push({
      financialYearEnd: fy,
      periodLength: FinancialPeriodLength.year,
      financialPeriod: fy,
      periodLabel: `${fyCode} Annual`,
      startDate: utcDate(startYear, 7, 1),
      endDate: utcDate(fy, 6, 30),
      quarterNumber: null,
      isAnnual: true,
      isAuditAdjustment: false,
    });

    // 12 monthly periods (M01 = July .. M12 = June)
    for (const m of SA_FY_MONTHS) {
      const calYear = m.prevYear ? startYear : fy;
      rows.push({
        financialYearEnd: fy,
        periodLength: FinancialPeriodLength.month,
        financialPeriod: m.period,
        periodLabel: `${fyCode} M${String(m.period).padStart(2, '0')} (${m.short} ${calYear})`,
        startDate: utcDate(calYear, m.calMonth, 1),
        endDate: lastDayOfMonth(calYear, m.calMonth),
        quarterNumber: m.q,
        isAnnual: false,
        isAuditAdjustment: false,
      });
    }

    // National Treasury audit adjustment periods 13 & 14 (recorded at 30 June)
    for (const adj of [13, 14] as const) {
      rows.push({
        financialYearEnd: fy,
        periodLength: FinancialPeriodLength.month,
        financialPeriod: adj,
        periodLabel: `${fyCode} P${adj} (Audit Adjustment)`,
        startDate: utcDate(fy, 6, 30),
        endDate: utcDate(fy, 6, 30),
        quarterNumber: 4,
        isAnnual: false,
        isAuditAdjustment: true,
      });
    }

    // 4 quarterly periods
    const quarters: readonly [number, Date, Date][] = [
      [1, utcDate(startYear, 7, 1), utcDate(startYear, 9, 30)],
      [2, utcDate(startYear, 10, 1), utcDate(startYear, 12, 31)],
      [3, utcDate(fy, 1, 1), utcDate(fy, 3, 31)],
      [4, utcDate(fy, 4, 1), utcDate(fy, 6, 30)],
    ];
    for (const [q, s, e] of quarters) {
      rows.push({
        financialYearEnd: fy,
        periodLength: FinancialPeriodLength.quarter,
        financialPeriod: q,
        periodLabel: `${fyCode} Q${q}`,
        startDate: s,
        endDate: e,
        quarterNumber: q,
        isAnnual: false,
        isAuditAdjustment: false,
      });
    }
  }
  return rows;
}

export async function seedFinancialPeriods(
  db: PlatformClient,
  fromYear = 2020,
  toYear = 2027,
): Promise<number> {
  const rows = buildSaFinancialPeriods(fromYear, toYear);
  await db.financialPeriod.createMany({
    data: rows,
    skipDuplicates: true,
  });
  return rows.length;
}
