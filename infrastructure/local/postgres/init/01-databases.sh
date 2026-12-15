#!/bin/bash
# Creates the local roles and databases. Runs automatically on the first start of the postgres container,
# and is idempotent so it can be re-run against an existing container:
#   docker compose exec -T -e M360_APP_PASSWORD -e M360_MIGRATOR_PASSWORD -e KEYCLOAK_DB_PASSWORD \
#     postgres bash -s < infrastructure/local/postgres/init/01-databases.sh
#
# Layout mirrors the production design (docs/MULTI_TENANCY.md, docs/DATABASE_DESIGN.md):
#   m360_platform     control plane (tenants, placements, licences) + public reference data. No tenant operational data.
#   m360_tenant_pool  pooled tenant database: tenant-owned rows carry municipality_id and are guarded by row-level
#                     security. Dedicated tenant databases (m360_tenant_<code>) use the same schema.
#   keycloak          identity provider
#
# Roles:
#   m360_migrator  owns the schemas and runs migrations. Not a superuser.
#   m360_app       used by the API and workers. DML only, NOBYPASSRLS, never owns tables, so RLS always applies.
set -euo pipefail

: "${M360_APP_PASSWORD:?M360_APP_PASSWORD is required}"
: "${M360_MIGRATOR_PASSWORD:?M360_MIGRATOR_PASSWORD is required}"
: "${KEYCLOAK_DB_PASSWORD:?KEYCLOAK_DB_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_pw="$M360_APP_PASSWORD" -v mig_pw="$M360_MIGRATOR_PASSWORD" -v kc_pw="$KEYCLOAK_DB_PASSWORD" <<-'EOSQL'
  SELECT format('CREATE ROLE %I LOGIN', r) FROM unnest(ARRAY['m360_app','m360_migrator','keycloak']) AS r
   WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec
  ALTER ROLE m360_app      WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';
  ALTER ROLE m360_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'mig_pw';
  ALTER ROLE keycloak      WITH LOGIN NOSUPERUSER PASSWORD :'kc_pw';

  SELECT format('CREATE DATABASE %I OWNER %I', d, o)
    FROM (VALUES ('m360_platform','m360_migrator'), ('m360_tenant_pool','m360_migrator'), ('keycloak','keycloak')) AS t(d, o)
   WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = d) \gexec
EOSQL

for db in m360_platform m360_tenant_pool; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-'EOSQL'
    -- PostGIS is not a trusted extension, so the superuser installs it once per database.
    CREATE EXTENSION IF NOT EXISTS postgis;
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE EXTENSION IF NOT EXISTS btree_gist;
EOSQL
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" -v db="$db" <<-'EOSQL'
    ALTER DATABASE :"db" SET timezone TO 'UTC';
    REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
    GRANT CONNECT, TEMPORARY ON DATABASE :"db" TO m360_app;
    -- Objects the migrator creates are usable (not owned) by the application role.
    ALTER DEFAULT PRIVILEGES FOR ROLE m360_migrator GRANT USAGE ON SCHEMAS TO m360_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE m360_migrator GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO m360_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE m360_migrator GRANT USAGE, SELECT ON SEQUENCES TO m360_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE m360_migrator GRANT EXECUTE ON FUNCTIONS TO m360_app;
EOSQL
done
