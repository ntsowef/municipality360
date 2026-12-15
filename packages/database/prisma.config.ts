// Prisma 7 configuration. Prisma no longer reads .env itself, so load the repository root .env for local use.
// CI and deployed environments set the variables directly.
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

loadEnv({ path: '../../.env', quiet: true });

// Commands that never connect (generate, validate, format) must work without a database URL, e.g. in image
// builds and CI quality jobs. Every other command needs the real URL and fails clearly without it.
const OFFLINE_COMMANDS = ['generate', 'validate', 'format', '--help', '-h', '--version', '-v'];
const url = process.env.PLATFORM_MIGRATION_DATABASE_URL;
const offline = process.argv.some((arg) => OFFLINE_COMMANDS.includes(arg));
if (!url && !offline) {
  throw new Error('PLATFORM_MIGRATION_DATABASE_URL is not set (see .env.example).');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Migrations run as the schema-owner role. The application connects as m360_app (DML only, no BYPASSRLS).
    // The placeholder is only reachable by offline commands, which never open a connection.
    url: url ?? 'postgresql://offline@localhost:1/offline',
  },
});
