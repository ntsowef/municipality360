// Circular dependency check across all workspace packages (E1-4, AGENTS.md §3: no circular module dependencies).
//   node tools/check-circular.ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import madge from 'madge';

const ROOTS = [
  'apps/api/src',
  'apps/worker/src',
  'apps/control-tower/src',
  'packages/auth/src',
  'packages/canonical-models/src',
  'packages/data-validation/src',
  'packages/database/src',
  'packages/graphql/src',
  'packages/integration-sdk/src',
  'packages/logger/src',
  'packages/permissions/src',
  'packages/reconciliation/src',
  'packages/revenue-engine/src',
  'packages/rules-engine/src',
  'packages/service-engine/src',
  'packages/shared-types/src',
  'packages/storage/src',
  'packages/telemetry/src',
  'packages/validation/src',
  'packages/workflow-engine/src',
];

async function main(): Promise<void> {
  const cwd = process.cwd();
  const cycles: string[] = [];

  for (const rel of ROOTS) {
    const abs = join(cwd, rel);
    if (!existsSync(abs)) continue;

    const tsConfigPath = join(cwd, rel, '..', 'tsconfig.json');
    const result = await madge(abs, {
      fileExtensions: ['ts', 'tsx'],
      excludeRegExp: [/(^|[/\\])generated([/\\]|$)/, /\.spec\.tsx?$/],
      ...(existsSync(tsConfigPath) ? { tsConfig: tsConfigPath } : {}),
    });

    for (const cycle of result.circular()) {
      cycles.push(`${rel}: ${cycle.join(' -> ')}`);
    }
  }

  if (cycles.length > 0) {
    console.error(`Circular dependency check FAILED (${cycles.length} cycle(s)):`);
    for (const c of cycles) console.error(`  - ${c}`);
    process.exit(1);
  }
  console.log(`Circular dependency check passed (${ROOTS.length} source trees scanned, 0 cycles).`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
