// Repository policy checks run in CI (job "repo-checks"). Node 24+ runs this TypeScript file directly.
//   node tools/check-repo.ts
// 1. Required documents exist and are not empty (master brief §32, AGENTS.md).
// 2. YAML and JSON configuration files parse.
// 3. No Python application code is reintroduced (ADR-0013: TypeScript for all custom services).
// 4. Synthetic scenario files declare is_synthetic: true (AGENTS.md C7).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { parse as parseYaml } from 'yaml';

const ROOT = process.cwd();
const failures: string[] = [];

const REQUIRED_DOCS = [
  'README.md',
  'AGENTS.md',
  'docs/PROJECT_CONTEXT.md',
  'docs/PRODUCT_STRATEGY.md',
  'docs/PRD.md',
  'docs/SRS.md',
  'docs/ARCHITECTURE.md',
  'docs/DATABASE_DESIGN.md',
  'docs/GRAPHQL_API.md',
  'docs/REST_API.md',
  'docs/MUNICIPAL_CONFIGURATION.md',
  'docs/MULTI_TENANCY.md',
  'docs/INTEGRATION_SPECIFICATION.md',
  'docs/DATA_DICTIONARY.md',
  'docs/DATA_ENGINEERING.md',
  'docs/RULES_ENGINE.md',
  'docs/WORKFLOW_ENGINE.md',
  'docs/SECURITY.md',
  'docs/THREAT_MODEL.md',
  'docs/INFRASTRUCTURE.md',
  'docs/COST_MODEL.md',
  'docs/DEPLOYMENT.md',
  'docs/DISASTER_RECOVERY.md',
  'docs/ROADMAP.md',
  'docs/TEST_PLAN.md',
  'docs/RISK_REGISTER.md',
  'docs/RESEARCH_SOURCES.md',
  'docs/CHANGELOG.md',
  'docs/BACKLOG.md',
  'docs/SPRINT_01_PROPOSAL.md',
  'docs/ASSUMPTIONS_AND_DEPENDENCIES.md',
  'docs/MUNICIPAL_FINANCE_API.md',
  'docs/SYNTHETIC_DATA.md',
  'docs/PHASE_0_ACCEPTANCE.md',
  'docs/adr/README.md',
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', '.turbo', 'generated']);

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else acc.push(path);
  }
  return acc;
}

for (const doc of REQUIRED_DOCS) {
  try {
    if (statSync(join(ROOT, doc)).size === 0) failures.push(`empty document: ${doc}`);
  } catch {
    failures.push(`missing document: ${doc}`);
  }
}

const files = walk(ROOT).map((f) => relative(ROOT, f).replace(/\\/g, '/'));

for (const file of files) {
  if (/\.(ya?ml)$/.test(file) && !file.startsWith('pnpm-lock')) {
    try {
      parseYaml(readFileSync(file, 'utf8'));
    } catch (e) {
      failures.push(`invalid YAML: ${file}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  if (file.endsWith('.json') && !file.includes('tsconfig')) {
    try {
      JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      failures.push(`invalid JSON: ${file}: ${(e as Error).message}`);
    }
  }
  if (file.endsWith('.py')) failures.push(`Python file not allowed (ADR-0013): ${file}`);
}

for (const file of files.filter((f) => f.startsWith('data/synthetic/scenarios/') && f.endsWith('.yaml'))) {
  const doc = parseYaml(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  const flag = doc?.is_synthetic ?? (doc?.scenario as Record<string, unknown> | undefined)?.is_synthetic;
  if (flag !== true) failures.push(`synthetic scenario without is_synthetic: true: ${file}`);
}

if (failures.length > 0) {
  console.error(`Repository checks failed (${failures.length}):\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`Repository checks passed (${REQUIRED_DOCS.length} documents, ${files.length} files scanned).`);
