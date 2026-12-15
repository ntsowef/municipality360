import { Client } from 'pg';

export interface RlsComplianceReport {
  tablesChecked: number;
  violations: string[];
}

interface TableRlsRow {
  table_name: string;
  has_municipality_id: boolean;
  municipality_id_not_null: boolean;
  rls_enabled: boolean;
  rls_forced: boolean;
  policy_count: number;
}

/**
 * Verifies every base or partitioned table in the `tenant` schema meets ADR-0015 / MULTI_TENANCY §5:
 * 1. Has a non-null `municipality_id uuid` column.
 * 2. Has `ENABLE ROW LEVEL SECURITY`.
 * 3. Has `FORCE ROW LEVEL SECURITY` (so even the table owner is bound).
 * 4. Has at least one RLS policy defined in `pg_policy`.
 *
 * Run as a blocking CI check on every pull request (Sprint 1, E2-4).
 */
export async function checkTenantRlsCompliance(connectionString: string): Promise<RlsComplianceReport> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query<TableRlsRow>(`
      SELECT
        c.relname AS table_name,
        EXISTS (
          SELECT 1
            FROM pg_attribute a
            JOIN pg_type t ON t.oid = a.atttypid
           WHERE a.attrelid = c.oid
             AND a.attname = 'municipality_id'
             AND NOT a.attisdropped
             AND t.typname = 'uuid'
        ) AS has_municipality_id,
        EXISTS (
          SELECT 1
            FROM pg_attribute a
           WHERE a.attrelid = c.oid
             AND a.attname = 'municipality_id'
             AND NOT a.attisdropped
             AND a.attnotnull
        ) AS municipality_id_not_null,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policy_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'tenant'
       AND c.relkind IN ('r', 'p')
     ORDER BY c.relname
    `);

    const violations: string[] = [];
    if (rows.length === 0) {
      violations.push('No tables found in schema "tenant" (has the tenant migration run?).');
    }

    for (const row of rows) {
      const fq = `tenant.${row.table_name}`;
      if (!row.has_municipality_id) {
        violations.push(`${fq}: missing municipality_id uuid column`);
      } else if (!row.municipality_id_not_null) {
        violations.push(`${fq}: municipality_id must be NOT NULL`);
      }
      if (!row.rls_enabled) {
        violations.push(`${fq}: ENABLE ROW LEVEL SECURITY is missing`);
      }
      if (!row.rls_forced) {
        violations.push(`${fq}: FORCE ROW LEVEL SECURITY is missing`);
      }
      if (row.policy_count < 1) {
        violations.push(`${fq}: no RLS policy defined in pg_policy`);
      }
    }

    return { tablesChecked: rows.length, violations };
  } finally {
    await client.end();
  }
}
