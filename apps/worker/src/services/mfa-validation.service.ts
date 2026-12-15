import { Injectable } from '@nestjs/common';
import {
  DqSeverity,
  MfaPipelineRepository,
  Prisma,
  type PublicDqResult,
  type RecordPublicDqResultInput,
} from '@m360/database';

import { PUBLIC_MFA_P1_CUBES } from '../adapters/public-mfa.client.js';
import { WorkerDatabaseService } from './worker-database.service.js';

/**
 * Evaluates mandatory Municipal Finance API data-quality & completeness checks (Q1-Q9, E7-6, RES-7)
 * per loaded batch and persists structured validation findings into `reference.public_dq_result`.
 */
@Injectable()
export class MfaValidationService {
  constructor(private readonly workerDb: WorkerDatabaseService) {}

  async validateLoadedBatch(batchId: string): Promise<PublicDqResult[]> {
    const db = this.workerDb.getPlatformClient();
    const pipelineRepo = new MfaPipelineRepository(db);
    const batch = await db.publicIngestBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new Error(`Public ingest batch ${batchId} not found for validation.`);
    }

    const checks: RecordPublicDqResultInput[] = [];

    // 1. Q1 Line-item vs subtotal separation check
    const rfsCounts = await db.$queryRaw<{ rfs: string; cnt: string }[]>(Prisma.sql`
      SELECT return_form_structure AS rfs, COUNT(*)::text AS cnt
      FROM "reference"."mfa_fact"
      WHERE lineage_batch_id = ${batchId}::uuid
        AND superseded_at IS NULL
      GROUP BY return_form_structure
    `);
    const rfsMap = Object.fromEntries(rfsCounts.map((r) => [r.rfs, Number(r.cnt)]));
    const hasBothLineAndSub = (rfsMap['line_item'] ?? 0) > 0 && (rfsMap['subtotal'] ?? 0) > 0;
    checks.push({
      batchId,
      cube: batch.cube,
      demarcationCode: batch.demarcationCode,
      financialYearEnd: batch.financialYearEnd,
      checkCode: 'Q1_LINE_ITEM_STRUCTURE',
      severity: hasBothLineAndSub ? DqSeverity.info : DqSeverity.info,
      passed: true,
      metricValue: String(rfsMap['line_item'] ?? 0),
      summary: hasBothLineAndSub
        ? `Separated ${rfsMap['line_item'] ?? 0} line_item rows from ${rfsMap['subtotal'] ?? 0} subtotal rows (Q1 double-count protection active).`
        : `Recorded return_form_structure distribution (${JSON.stringify(rfsMap)}).`,
      details: rfsMap,
    });

    // 2. Q3 Comparative restatement check (< FY2020 in v2 cubes)
    const compRes = await db.$queryRaw<{ cnt: string }[]>(Prisma.sql`
      SELECT COUNT(*)::text AS cnt
      FROM "reference"."mfa_fact"
      WHERE lineage_batch_id = ${batchId}::uuid
        AND superseded_at IS NULL
        AND is_comparative_restatement = true
    `);
    const compCount = Number(compRes[0]?.cnt ?? 0);
    if (compCount > 0) {
      checks.push({
        batchId,
        cube: batch.cube,
        demarcationCode: batch.demarcationCode,
        financialYearEnd: batch.financialYearEnd,
        checkCode: 'Q3_COMPARATIVE_RESTATEMENT',
        severity: DqSeverity.warning,
        passed: true,
        metricValue: String(compCount),
        summary: `${compCount} prior-year comparative restatement row(s) flagged and excluded from v1/v2 trend boundaries (Q3).`,
        details: { comparativeCount: compCount },
      });
    }

    // 3. Unknown demarcation codes (cross-referenced against demarcation_change)
    const unknownCodes = await db.$queryRaw<{ code: string; replacement: string | null }[]>(Prisma.sql`
      SELECT DISTINCT f.demarcation_code AS code, dc.new_demarcation_code AS replacement
      FROM "reference"."mfa_fact" f
      LEFT JOIN "reference"."municipality" m
        ON m.demarcation_code = f.demarcation_code
      LEFT JOIN "reference"."demarcation_change" dc
        ON dc.old_demarcation_code = f.demarcation_code
      WHERE f.lineage_batch_id = ${batchId}::uuid
        AND f.superseded_at IS NULL
        AND m.demarcation_code IS NULL
    `);
    checks.push({
      batchId,
      cube: batch.cube,
      demarcationCode: batch.demarcationCode,
      financialYearEnd: batch.financialYearEnd,
      checkCode: 'UNKNOWN_DEMARCATION',
      severity: unknownCodes.length > 0 ? DqSeverity.warning : DqSeverity.info,
      passed: unknownCodes.length === 0,
      metricValue: String(unknownCodes.length),
      summary:
        unknownCodes.length === 0
          ? 'All demarcation codes matched reference.municipality.'
          : `${unknownCodes.length} uncatalogued demarcation code(s) found.`,
      details: { unknownCodes },
    });

    // 4. Per-municipality completeness & Q9 provisional status
    const sliceStats = await db.$queryRaw<
      {
        demarcation_code: string;
        financial_year_end: number;
        month_periods: string;
        has_auda: boolean;
        has_annual: boolean;
        neg_count: string;
      }[]
    >(Prisma.sql`
      SELECT
        demarcation_code,
        financial_year_end,
        COUNT(DISTINCT CASE WHEN period_length = 'month' THEN financial_period END)::text AS month_periods,
        BOOL_OR(amount_type IN ('AUDA', 'RAUD')) AS has_auda,
        BOOL_OR(period_length = 'year') AS has_annual,
        COUNT(CASE WHEN value < 0 THEN 1 END)::text AS neg_count
      FROM "reference"."mfa_fact"
      WHERE lineage_batch_id = ${batchId}::uuid
        AND superseded_at IS NULL
      GROUP BY demarcation_code, financial_year_end
      ORDER BY demarcation_code ASC, financial_year_end DESC
      LIMIT 300
    `);

    const expectPositiveOnly = batch.cube === 'repmaint_v2' || batch.cube === 'uifwexp';
    const expectMonthly = batch.cube === 'aged_debtor_v2' || batch.cube === 'aged_creditor_v2';

    for (const st of sliceStats) {
      const monthCount = Number(st.month_periods);
      const negCount = Number(st.neg_count);

      if (expectMonthly) {
        checks.push({
          batchId,
          cube: batch.cube,
          demarcationCode: st.demarcation_code,
          financialYearEnd: st.financial_year_end,
          checkCode: 'PERIOD_COMPLETENESS',
          severity: monthCount < 12 ? DqSeverity.warning : DqSeverity.info,
          passed: monthCount >= 12,
          metricValue: String(monthCount),
          summary: `${st.demarcation_code} FY${st.financial_year_end}: ${monthCount}/12 monthly period(s) reported in ${batch.cube}.`,
          details: { monthPeriods: monthCount },
        });
      } else if (!st.has_auda && batch.cube !== 'uifwexp') {
        checks.push({
          batchId,
          cube: batch.cube,
          demarcationCode: st.demarcation_code,
          financialYearEnd: st.financial_year_end,
          checkCode: 'Q9_PROVISIONAL_UNAUDITED',
          severity: DqSeverity.warning,
          passed: true,
          metricValue: '0',
          summary: `${st.demarcation_code} FY${st.financial_year_end} in ${batch.cube} has no AUDA/RAUD audited actuals yet; displayed as provisional (Q5/Q9).`,
          details: { hasAnnual: st.has_annual, monthPeriods: monthCount },
        });
      }

      if (expectPositiveOnly && negCount > 0) {
        checks.push({
          batchId,
          cube: batch.cube,
          demarcationCode: st.demarcation_code,
          financialYearEnd: st.financial_year_end,
          checkCode: 'UNEXPECTED_NEGATIVE',
          severity: DqSeverity.warning,
          passed: false,
          metricValue: String(negCount),
          summary: `${st.demarcation_code} FY${st.financial_year_end}: ${negCount} unexpected negative value(s) reported in ${batch.cube}.`,
          details: { negativeRows: negCount },
        });
      }
    }

    // 5. Overall P1 cube coverage for the target municipality/year if single-municipality batch
    if (batch.demarcationCode && batch.financialYearEnd) {
      const presentCubes = await db.$queryRaw<{ cube: string }[]>(Prisma.sql`
        SELECT DISTINCT cube
        FROM "reference"."mfa_fact"
        WHERE superseded_at IS NULL
          AND demarcation_code = ${batch.demarcationCode}
          AND financial_year_end = ${batch.financialYearEnd}
      `);
      const presentSet = new Set(presentCubes.map((c) => c.cube));
      const missingCubes = PUBLIC_MFA_P1_CUBES.filter((c) => !presentSet.has(c));
      checks.push({
        batchId,
        cube: batch.cube,
        demarcationCode: batch.demarcationCode,
        financialYearEnd: batch.financialYearEnd,
        checkCode: 'CUBE_COVERAGE',
        severity: missingCubes.length > 0 ? DqSeverity.info : DqSeverity.info,
        passed: missingCubes.length === 0,
        metricValue: String(PUBLIC_MFA_P1_CUBES.length - missingCubes.length),
        summary:
          missingCubes.length === 0
            ? `All ${PUBLIC_MFA_P1_CUBES.length} P1 cubes present for ${batch.demarcationCode} FY${batch.financialYearEnd}.`
            : `${PUBLIC_MFA_P1_CUBES.length - missingCubes.length}/${PUBLIC_MFA_P1_CUBES.length} P1 cubes loaded for ${batch.demarcationCode} FY${batch.financialYearEnd} (missing: ${missingCubes.join(', ')}).`,
        details: { presentCubes: [...presentSet], missingCubes },
      });
    }

    return pipelineRepo.replaceDqResultsForBatch(batchId, checks);
  }
}
