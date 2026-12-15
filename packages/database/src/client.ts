import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/prisma/client.js';

export type PlatformClient = PrismaClient;

export interface PlatformClientOptions {
  /** Connection string for the application role (m360_app). Never the migrator or a superuser. */
  connectionString: string;
  /** Maximum pooled connections for this process. */
  poolMax?: number;
  /** Shown in pg_stat_activity; helps operators attribute load to a process type. */
  applicationName?: string;
}

/**
 * Creates a Prisma client for the platform database using the node-postgres driver adapter (Prisma 7).
 * One client per process; it owns its pool. Call `$disconnect()` on shutdown.
 */
export function createPlatformClient(options: PlatformClientOptions): PlatformClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.poolMax ?? 10,
    application_name: options.applicationName ?? 'm360',
    // Every session runs in UTC; display conversion to Africa/Johannesburg happens at the edge (AGENTS.md §4).
    options: '-c timezone=UTC',
  });
  return new PrismaClient({ adapter });
}
