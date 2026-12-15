/**
 * Test support: throwaway PostGIS databases (platform + tenant pool) built like real ones
 * (init script → migrations → seeds), plus optional PgBouncer transaction-pooling proxy.
 * Import from '@m360/database/testing' in integration tests only. Requires Docker.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import {
  GenericContainer,
  Network,
  Wait,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';

import { createPlatformClient } from '../client.js';
import { seedDemoTenants, seedModules } from '../seed-control.js';
import { seedReferenceData } from '../seed-reference.js';
import { seedResearchReferenceCatalogues } from '../seed-research-indicators.js';
import {
  seedDemoTenantAccess,
  seedDemoTenantBaselineConfig,
  seedDemoTenantConnect,
  seedDemoTenantConnectSprint2,
  seedDemoTenantConnectSprint3,
  seedDemoTenantConnectSprint4,
  seedDemoTenantConnectSprint5,
  seedDemoTenantGeoAreas,
  seedDemoTenantGovernanceSprint1,
  seedDemoTenantGovernanceSprint2,
  seedDemoTenantGovernanceSprint3,
  seedDemoTenantGovernanceSprint4,
  seedDemoTenantIndigentSprint10,
  seedDemoTenantIndigentSprint7,
  seedDemoTenantIndigentSprint8,
  seedDemoTenantIndigentSprint9,
  seedDemoTenantOrgUnits,
  seedDemoTenantRevenueSprint1,
  seedDemoTenantRevenueSprint2,
  seedDemoTenantRevenueSprint3,
  seedDemoTenantServiceSprint4,
  seedDemoTenantServiceSprint5,
  seedDemoTenantServiceSprint6,
} from '../seed-tenant.js';
import { createTenantClient } from '../tenant/tenant-context.js';

export const POSTGIS_IMAGE = 'postgis/postgis:17-3.6';
export const PGBOUNCER_IMAGE = 'edoburu/pgbouncer:v1.26.1-p0';

const PACKAGE_ROOT = resolve(__dirname, '..', '..');
const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');
const INIT_SCRIPT = join(REPO_ROOT, 'infrastructure', 'local', 'postgres', 'init', '01-databases.sh');

// Throwaway credentials for a container that lives for one test run. Not secrets.
const PASSWORDS = { app: 'test-app-pw', migrator: 'test-migrator-pw', keycloak: 'test-keycloak-pw' };

export interface PlatformTestDatabase {
  container: StartedPostgreSqlContainer;
  /** m360_app on m360_platform: what the API and workers use. */
  appUrl: string;
  /** m360_migrator on m360_platform: owns the schema. */
  migratorUrl: string;
  /** Superuser on m360_platform, for assertions about the database itself. */
  superuserUrl: string;
  /** m360_app on m360_tenant_pool (DML only, NOBYPASSRLS). */
  tenantAppUrl: string;
  /** m360_migrator on m360_tenant_pool. */
  tenantMigratorUrl: string;
  /** Superuser on m360_tenant_pool. */
  tenantSuperuserUrl: string;
  /** Optional PgBouncer transaction-pooling URL for m360_tenant_pool (when withPgBouncer is true). */
  pgBouncerTenantAppUrl?: string;
  stop(): Promise<void>;
}

export interface StartTestDatabaseOptions {
  /** Also start PgBouncer in transaction pooling mode with a pool of size 2 (for pool-leak tests). */
  withPgBouncer?: boolean;
  /** Seed synthetic demo tenants (`demo-a`, `demo-b`) and synthetic org units (default: true). */
  seedDemo?: boolean;
}

export async function startPlatformTestDatabase(
  options: StartTestDatabaseOptions = {},
): Promise<PlatformTestDatabase> {
  const seedDemo = options.seedDemo ?? true;
  let network: StartedNetwork | undefined;
  let pgbouncer: StartedTestContainer | undefined;

  let builder = new PostgreSqlContainer(POSTGIS_IMAGE)
    .withDatabase('postgres')
    .withUsername('m360_test_admin')
    .withPassword('test-superuser-pw');

  if (options.withPgBouncer) {
    network = await new Network().start();
    builder = builder.withNetwork(network).withNetworkAliases('postgres');
  }

  const container = await builder.start();

  try {
    // 1. The real init script: roles, databases, extensions, default privileges.
    await container.copyContentToContainer([
      { content: readFileSync(INIT_SCRIPT, 'utf8').replace(/\r\n/g, '\n'), target: '/tmp/init.sh' },
    ]);
    const init = await container.exec(['bash', '/tmp/init.sh'], {
      env: {
        POSTGRES_USER: 'm360_test_admin',
        M360_APP_PASSWORD: PASSWORDS.app,
        M360_MIGRATOR_PASSWORD: PASSWORDS.migrator,
        KEYCLOAK_DB_PASSWORD: PASSWORDS.keycloak,
      },
    });
    if (init.exitCode !== 0) throw new Error(`init script failed: ${init.output}`);

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    const urlFor = (dbName: string, user: string, pw: string) =>
      `postgresql://${user}:${pw}@${host}:${port}/${dbName}`;
    const migratorUrl = urlFor('m360_platform', 'm360_migrator', PASSWORDS.migrator);
    const tenantMigratorUrl = urlFor('m360_tenant_pool', 'm360_migrator', PASSWORDS.migrator);
    const tenantAppUrl = urlFor('m360_tenant_pool', 'm360_app', PASSWORDS.app);

    // 2. Apply both platform and tenant migrations through the Prisma CLI as m360_migrator.
    const prismaCli = require.resolve('prisma/build/index.js', { paths: [PACKAGE_ROOT] });
    const runMigrate = (args: string[], extraEnv: Record<string, string>) => {
      const res = spawnSync(process.execPath, [prismaCli, ...args], {
        cwd: PACKAGE_ROOT,
        env: { ...process.env, ...extraEnv },
        encoding: 'utf8',
      });
      if (res.status !== 0) {
        throw new Error(`prisma ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
      }
    };
    runMigrate(['migrate', 'deploy'], { PLATFORM_MIGRATION_DATABASE_URL: migratorUrl });
    runMigrate(['migrate', 'deploy', '--config', 'prisma.tenant.config.ts'], {
      TENANT_POOL_MIGRATION_DATABASE_URL: tenantMigratorUrl,
    });

    // 3. Seed reference data, platform modules, and optionally synthetic demo tenants + org units.
    const seedClient = createPlatformClient({ connectionString: migratorUrl, poolMax: 1 });
    try {
      await seedReferenceData(seedClient);
      await seedModules(seedClient);
      await seedResearchReferenceCatalogues(seedClient);
      if (seedDemo) {
        await seedDemoTenants(seedClient);
      }
    } finally {
      await seedClient.$disconnect();
    }

    if (seedDemo) {
      const tenantSeedClient = createTenantClient({ connectionString: tenantAppUrl, poolMax: 1 });
      try {
        await seedDemoTenantOrgUnits(tenantSeedClient);
        await seedDemoTenantGeoAreas(tenantSeedClient);
        await seedDemoTenantBaselineConfig(tenantSeedClient);
        await seedDemoTenantAccess(tenantSeedClient);
        await seedDemoTenantConnect(tenantSeedClient);
        await seedDemoTenantConnectSprint2(tenantSeedClient);
        await seedDemoTenantConnectSprint3(tenantSeedClient);
        await seedDemoTenantConnectSprint4(tenantSeedClient);
        await seedDemoTenantConnectSprint5(tenantSeedClient);
        await seedDemoTenantRevenueSprint1(tenantSeedClient);
        await seedDemoTenantRevenueSprint2(tenantSeedClient);
        await seedDemoTenantRevenueSprint3(tenantSeedClient);
        await seedDemoTenantServiceSprint4(tenantSeedClient);
        await seedDemoTenantServiceSprint5(tenantSeedClient);
        await seedDemoTenantServiceSprint6(tenantSeedClient);
        await seedDemoTenantGovernanceSprint1(tenantSeedClient);
        await seedDemoTenantGovernanceSprint2(tenantSeedClient);
        await seedDemoTenantGovernanceSprint3(tenantSeedClient);
        await seedDemoTenantGovernanceSprint4(tenantSeedClient);
        await seedDemoTenantIndigentSprint7(tenantSeedClient);
        await seedDemoTenantIndigentSprint8(tenantSeedClient);
        await seedDemoTenantIndigentSprint9(tenantSeedClient);
        await seedDemoTenantIndigentSprint10(tenantSeedClient);
      } finally {
        await tenantSeedClient.$disconnect();
      }
    }

    // 4. Optional PgBouncer in transaction pooling mode with pool size 2 for pool-leak verification.
    let pgBouncerTenantAppUrl: string | undefined;
    if (options.withPgBouncer && network) {
      pgbouncer = await new GenericContainer(PGBOUNCER_IMAGE)
        .withNetwork(network)
        .withEnvironment({
          DB_HOST: 'postgres',
          DB_PORT: '5432',
          DB_NAME: 'm360_tenant_pool',
          DB_USER: 'm360_app',
          DB_PASSWORD: PASSWORDS.app,
          AUTH_TYPE: 'scram-sha-256',
          POOL_MODE: 'transaction',
          DEFAULT_POOL_SIZE: '2',
          MIN_POOL_SIZE: '2',
          MAX_CLIENT_CONN: '100',
          IGNORE_STARTUP_PARAMETERS: 'extra_float_digits,options',
        })
        .withExposedPorts(5432)
        .withWaitStrategy(Wait.forListeningPorts())
        .start();
      const bouncerHost = pgbouncer.getHost();
      const bouncerPort = pgbouncer.getMappedPort(5432);
      pgBouncerTenantAppUrl = `postgresql://m360_app:${PASSWORDS.app}@${bouncerHost}:${bouncerPort}/m360_tenant_pool`;
    }

    return {
      container,
      appUrl: urlFor('m360_platform', 'm360_app', PASSWORDS.app),
      migratorUrl,
      superuserUrl: urlFor('m360_platform', 'm360_test_admin', 'test-superuser-pw'),
      tenantAppUrl,
      tenantMigratorUrl,
      tenantSuperuserUrl: urlFor('m360_tenant_pool', 'm360_test_admin', 'test-superuser-pw'),
      pgBouncerTenantAppUrl,
      stop: async () => {
        if (pgbouncer) await pgbouncer.stop();
        await container.stop();
        if (network) await network.stop();
      },
    };
  } catch (error) {
    if (pgbouncer) await pgbouncer.stop().catch(() => undefined);
    await container.stop().catch(() => undefined);
    if (network) await network.stop().catch(() => undefined);
    throw error;
  }
}

/** A synthetic square around a point, for spatial tests. Never a real boundary. */
export function syntheticSquare(longitude: number, latitude: number, halfSizeDegrees = 0.05): string {
  const [w, e, s, n] = [
    longitude - halfSizeDegrees,
    longitude + halfSizeDegrees,
    latitude - halfSizeDegrees,
    latitude + halfSizeDegrees,
  ];
  return JSON.stringify({
    type: 'Polygon',
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  });
}
