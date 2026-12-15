// Database backup utility (docs/DISASTER_RECOVERY.md §2, §4).
// Creates custom-format pg_dump archives for `m360_platform` and `m360_tenant_pool` with a SHA-256 manifest
// under `data/backups/<timestamp>/`. Never prints credentials or connection URIs.
//
// Usage: pnpm db:backup
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface BackupEntry {
  database: string;
  file: string;
  bytes: number;
  sha256: string;
}

function dumpDatabase(dbName: string, outPath: string, pgUser: string): void {
  const res = spawnSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'pg_dump', '-U', pgUser, '-Fc', dbName],
    { encoding: null, maxBuffer: 256 * 1024 * 1024 },
  );
  if (res.status !== 0) {
    const errText = res.stderr ? res.stderr.toString('utf8') : 'pg_dump failed';
    throw new Error(`Backup of ${dbName} failed: ${errText.trim()}`);
  }
  writeFileSync(outPath, res.stdout);
}

function main(): void {
  const pgUser = process.env.POSTGRES_SUPERUSER ?? 'm360_admin';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = join(process.cwd(), 'data', 'backups', stamp);
  mkdirSync(backupDir, { recursive: true });

  const targets = ['m360_platform', 'm360_tenant_pool'];
  const entries: BackupEntry[] = [];

  for (const dbName of targets) {
    const file = `${dbName}.dump`;
    const outPath = join(backupDir, file);
    dumpDatabase(dbName, outPath, pgUser);
    const bytes = readFileSync(outPath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    entries.push({ database: dbName, file, bytes: bytes.byteLength, sha256 });
    console.log(
      `Backed up ${dbName} -> ${file} (${bytes.byteLength} bytes, sha256=${sha256.slice(0, 12)}...)`,
    );
  }

  const manifestPath = join(backupDir, 'manifest.json');
  writeFileSync(
    manifestPath,
    JSON.stringify({ version: 1, createdAt: new Date().toISOString(), entries }, null, 2),
  );
  console.log(`Backup manifest written to ${manifestPath}`);
}

main();
