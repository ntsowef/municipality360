import { once } from 'node:events';

import { Pool } from 'pg';
import { from as copyFrom } from 'pg-copy-streams';

export interface MfaFactStageRow {
  cube: string;
  demarcationCode: string;
  financialYearEnd: number;
  periodLength: 'month' | 'year';
  financialPeriod: number;
  amountType: string;
  itemCode: string;
  functionCode: string;
  extraDimCode: string;
  measure: string;
  /** Exact decimal string (e.g. "125087958025.00") or null (nulls preserved in Silver, MFA-4). */
  value: string | null;
  returnFormStructure: 'line_item' | 'subtotal' | 'heading' | 'unknown';
  isComparativeRestatement: boolean;
}

export interface MfaCopyLoadResult {
  rowsStaged: number;
  rowsInserted: number;
  rowsSuperseded: number;
  rowsUnchanged: number;
}

/** Escapes a text value for PostgreSQL COPY text format (tab-delimited, \N = NULL). */
export function escapeCopyText(value: string | null | undefined): string {
  if (value === null || value === undefined) return '\\N';
  return value.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
}

function serializeStageLine(row: MfaFactStageRow): string {
  return (
    [
      escapeCopyText(row.cube),
      escapeCopyText(row.demarcationCode),
      String(row.financialYearEnd),
      escapeCopyText(row.periodLength),
      String(row.financialPeriod),
      escapeCopyText(row.amountType),
      escapeCopyText(row.itemCode),
      escapeCopyText(row.functionCode),
      escapeCopyText(row.extraDimCode),
      escapeCopyText(row.measure),
      row.value === null ? '\\N' : escapeCopyText(row.value),
      escapeCopyText(row.returnFormStructure),
      row.isComparativeRestatement ? 't' : 'f',
    ].join('\t') + '\n'
  );
}

const DEFAULT_CHUNK_SIZE = 5_000;

/**
 * Bounded-memory streaming PostgreSQL COPY + set-based SQL supersession loader for `reference.mfa_fact`
 * (ADR-0018, docs/DATA_ENGINEERING.md §2, docs/MUNICIPAL_FINANCE_API.md §8).
 *
 * Uses a transaction-scoped TEMP table (`ON COMMIT DROP`) so `m360_app` needs only `TEMPORARY` + DML grants.
 */
export class MfaCopyLoader {
  private readonly pool: Pool;
  private readonly ownsPool: boolean;

  constructor(connectionStringOrPool: string | Pool) {
    if (typeof connectionStringOrPool === 'string') {
      this.pool = new Pool({
        connectionString: connectionStringOrPool,
        max: 2,
        application_name: 'm360-mfa-copy',
      });
      this.ownsPool = true;
    } else {
      this.pool = connectionStringOrPool;
      this.ownsPool = false;
    }
  }

  async loadFactsStream(
    batchId: string,
    rows: AsyncIterable<MfaFactStageRow> | Iterable<MfaFactStageRow>,
    chunkSize = DEFAULT_CHUNK_SIZE,
  ): Promise<MfaCopyLoadResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`
        CREATE TEMP TABLE _mfa_fact_stage (
          cube VARCHAR(60) NOT NULL,
          demarcation_code VARCHAR(10) NOT NULL,
          financial_year_end INTEGER NOT NULL,
          period_length VARCHAR(10) NOT NULL,
          financial_period INTEGER NOT NULL,
          amount_type VARCHAR(20) NOT NULL,
          item_code VARCHAR(40) NOT NULL,
          function_code VARCHAR(40) NOT NULL,
          extra_dim_code VARCHAR(40) NOT NULL,
          measure VARCHAR(30) NOT NULL,
          value NUMERIC(20, 2),
          return_form_structure VARCHAR(20) NOT NULL,
          is_comparative_restatement BOOLEAN NOT NULL
        ) ON COMMIT DROP
      `);

      const copyStream = client.query(
        copyFrom(
          `COPY _mfa_fact_stage (
            cube, demarcation_code, financial_year_end, period_length, financial_period,
            amount_type, item_code, function_code, extra_dim_code, measure,
            value, return_form_structure, is_comparative_restatement
          ) FROM STDIN`,
        ),
      );

      let rowsStaged = 0;
      let chunkBuf: string[] = [];

      const flushChunk = async () => {
        if (chunkBuf.length === 0) return;
        const payload = chunkBuf.join('');
        chunkBuf = [];
        if (!copyStream.write(payload)) {
          await once(copyStream, 'drain');
        }
      };

      const streamFinished = new Promise<void>((resolve, reject) => {
        copyStream.once('finish', resolve);
        copyStream.once('error', reject);
      });

      try {
        for await (const row of rows) {
          chunkBuf.push(serializeStageLine(row));
          rowsStaged += 1;
          if (chunkBuf.length >= chunkSize) {
            await flushChunk();
          }
        }
        await flushChunk();
        copyStream.end();
        await streamFinished;
      } catch (err) {
        copyStream.destroy();
        throw err;
      }

      if (rowsStaged === 0) {
        await client.query('COMMIT');
        return { rowsStaged: 0, rowsInserted: 0, rowsSuperseded: 0, rowsUnchanged: 0 };
      }

      // Deduplicate within the incoming batch on the natural key (last row in batch wins).
      await client.query(`
        CREATE TEMP TABLE _mfa_fact_dedup ON COMMIT DROP AS
        SELECT DISTINCT ON (
          cube, demarcation_code, financial_year_end, period_length, financial_period,
          amount_type, item_code, function_code, extra_dim_code, measure
        )
          cube, demarcation_code, financial_year_end, period_length, financial_period,
          amount_type, item_code, function_code, extra_dim_code, measure,
          value, return_form_structure, is_comparative_restatement
        FROM _mfa_fact_stage
      `);

      // Q4 Supersession: mark existing active rows as superseded when an amended submission changes the value/metadata.
      const supersedeRes = await client.query(
        `
        UPDATE "reference"."mfa_fact" f
           SET superseded_at = NOW(),
               superseded_by_batch_id = $1::uuid
          FROM _mfa_fact_dedup s
         WHERE f.superseded_at IS NULL
           AND f.cube = s.cube
           AND f.demarcation_code = s.demarcation_code
           AND f.financial_year_end = s.financial_year_end
           AND f.period_length = s.period_length
           AND f.financial_period = s.financial_period
           AND f.amount_type = s.amount_type
           AND f.item_code = s.item_code
           AND f.function_code = s.function_code
           AND f.extra_dim_code = s.extra_dim_code
           AND f.measure = s.measure
           AND (
             f.value IS DISTINCT FROM s.value
             OR f.return_form_structure IS DISTINCT FROM s.return_form_structure
             OR f.is_comparative_restatement IS DISTINCT FROM s.is_comparative_restatement
           )
        `,
        [batchId],
      );
      const rowsSuperseded = supersedeRes.rowCount ?? 0;

      // Insert new rows and newly-amended replacements (skip identical unchanged active rows -> idempotent).
      const insertRes = await client.query(
        `
        INSERT INTO "reference"."mfa_fact" (
          cube, demarcation_code, financial_year_end, period_length, financial_period,
          amount_type, item_code, function_code, extra_dim_code, measure,
          value, return_form_structure, is_comparative_restatement, lineage_batch_id
        )
        SELECT
          s.cube, s.demarcation_code, s.financial_year_end, s.period_length, s.financial_period,
          s.amount_type, s.item_code, s.function_code, s.extra_dim_code, s.measure,
          s.value, s.return_form_structure, s.is_comparative_restatement, $1::uuid
        FROM _mfa_fact_dedup s
        WHERE NOT EXISTS (
          SELECT 1
          FROM "reference"."mfa_fact" f
          WHERE f.superseded_at IS NULL
            AND f.cube = s.cube
            AND f.demarcation_code = s.demarcation_code
            AND f.financial_year_end = s.financial_year_end
            AND f.period_length = s.period_length
            AND f.financial_period = s.financial_period
            AND f.amount_type = s.amount_type
            AND f.item_code = s.item_code
            AND f.function_code = s.function_code
            AND f.extra_dim_code = s.extra_dim_code
            AND f.measure = s.measure
        )
        `,
        [batchId],
      );
      const rowsInserted = insertRes.rowCount ?? 0;

      const dedupCountRes = await client.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM _mfa_fact_dedup',
      );
      const dedupCount = Number(dedupCountRes.rows[0]?.cnt ?? 0);
      const rowsUnchanged = Math.max(0, dedupCount - rowsInserted);

      await client.query('COMMIT');
      return { rowsStaged, rowsInserted, rowsSuperseded, rowsUnchanged };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.ownsPool) {
      await this.pool.end();
    }
  }
}
