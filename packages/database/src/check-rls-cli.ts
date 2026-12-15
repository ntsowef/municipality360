// Blocking CI check: verifies every table in the `tenant` schema has municipality_id, ENABLE + FORCE RLS, and a policy.
import { config as loadEnv } from 'dotenv';

import { checkTenantRlsCompliance } from './tenant/check-rls.js';

loadEnv({ path: '../../.env', quiet: true });

async function main(): Promise<void> {
  const url = process.env.TENANT_POOL_MIGRATION_DATABASE_URL ?? process.env.TENANT_POOL_DATABASE_URL;
  if (!url) {
    throw new Error('TENANT_POOL_MIGRATION_DATABASE_URL (or TENANT_POOL_DATABASE_URL) is not set.');
  }
  const report = await checkTenantRlsCompliance(url);
  if (report.violations.length > 0) {
    console.error(`RLS compliance check FAILED (${report.violations.length} violation(s)):`);
    for (const v of report.violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`RLS compliance check passed (${report.tablesChecked} table(s) in schema "tenant" verified).`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
