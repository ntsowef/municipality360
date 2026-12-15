// Prisma 7 configuration for the tenant schema (m360_tenant_pool and dedicated tenant databases).
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

loadEnv({ path: '../../.env', quiet: true });

const OFFLINE_COMMANDS = ['generate', 'validate', 'format', '--help', '-h', '--version', '-v'];
const url = process.env.TENANT_POOL_MIGRATION_DATABASE_URL;
const offline = process.argv.some((arg) => OFFLINE_COMMANDS.includes(arg));
if (!url && !offline) {
  throw new Error('TENANT_POOL_MIGRATION_DATABASE_URL is not set (see .env.example).');
}

export default defineConfig({
  schema: 'prisma/tenant/schema.prisma',
  migrations: { path: 'prisma/tenant/migrations' },
  datasource: {
    url: url ?? 'postgresql://offline@localhost:1/offline',
  },
});
