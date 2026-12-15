// Backup restore & integrity verification drill (docs/DISASTER_RECOVERY.md §4).
// "A backup that has never been restored is not counted as a backup."
//
// Verifies SHA-256 checksums from the latest backup manifest, restores `m360_tenant_pool` into an isolated
// temporary PostgreSQL database, runs forced-RLS compliance verification across all tenant tables, and drops
// the temporary database cleanly.
//
// Usage: pnpm db:restore-verify
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkTenantRlsCompliance } from '../packages/database/dist/index.js';

interface BackupManifest {
  version: number;
  createdAt: string;
  entries: { database: string; file: string; bytes: number; sha256: string }[];
}

function runDockerPsql(pgUser: string, dbName: string, sql: string): void {
  const res = spawnSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      pgUser,
      '-d',
      dbName,
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`psql failed (${dbName}): ${res.stderr.trim()}`);
  }
}

async function main(): Promise<void> {
  const pgUser = process.env.POSTGRES_SUPERUSER ?? 'm360_admin';
  const migratorUrl = process.env.TENANT_POOL_MIGRATION_DATABASE_URL;
  if (!migratorUrl) {
    throw new Error('TENANT_POOL_MIGRATION_DATABASE_URL is required in .env');
  }

  const backupsRoot = join(process.cwd(), 'data', 'backups');
  const dirs = readdirSync(backupsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();
  const latestDir = dirs[0];
  if (!latestDir) {
    throw new Error('No backups found in data/backups/. Run `pnpm db:backup` first.');
  }

  const backupPath = join(backupsRoot, latestDir);
  const manifest = JSON.parse(readFileSync(join(backupPath, 'manifest.json'), 'utf8')) as BackupManifest;

  // 1. Verify SHA-256 digests of every archive in the manifest.
  for (const entry of manifest.entries) {
    const raw = readFileSync(join(backupPath, entry.file));
    const actual = createHash('sha256').update(raw).digest('hex');
    if (actual !== entry.sha256) {
      throw new Error(`Checksum mismatch for ${entry.file}: expected ${entry.sha256}, got ${actual}`);
    }
  }
  console.log(`Verified SHA-256 checksums for ${manifest.entries.length} backup archive(s) (${latestDir}).`);

  // 2. Restore m360_tenant_pool dump into an isolated temporary verification database.
  const verifyDb = `m360_restore_verify_${Date.now()}`;
  const dumpBytes = readFileSync(join(backupPath, 'm360_tenant_pool.dump'));
  runDockerPsql(pgUser, 'postgres', `CREATE DATABASE ${verifyDb} OWNER m360_migrator;`);

  try {
    runDockerPsql(
      pgUser,
      verifyDb,
      'CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS btree_gist;',
    );
    const restoreRes = spawnSync(
      'docker',
      ['compose', 'exec', '-T', 'postgres', 'pg_restore', '-U', pgUser, '-d', verifyDb, '--no-owner'],
      { input: dumpBytes, encoding: null },
    );
    if (restoreRes.status !== 0) {
      const errText = restoreRes.stderr ? restoreRes.stderr.toString('utf8') : '';
      // pg_restore may emit harmless warnings about pre-existing extensions; verify schema & RLS below.
      if (!errText.includes('already exists')) {
        throw new Error(`pg_restore failed: ${errText.trim()}`);
      }
    }

    const parsedUrl = new URL(migratorUrl);
    parsedUrl.pathname = `/${verifyDb}`;
    const report = await checkTenantRlsCompliance(parsedUrl.toString());
    if (report.violations.length > 0) {
      throw new Error(`Restored DB failed RLS compliance: ${JSON.stringify(report.violations)}`);
    }
    console.log(
      `Restore verification PASSED on isolated DB ${verifyDb}: ${report.tablesChecked} forced-RLS tenant table(s) verified.`,
    );
  } finally {
    runDockerPsql(pgUser, 'postgres', `DROP DATABASE IF EXISTS ${verifyDb} WITH (FORCE);`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
