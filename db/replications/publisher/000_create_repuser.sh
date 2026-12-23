#!/usr/bin/env bash
set -euo pipefail

# Create the logical replication role and grant read-only access to the target database.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v db_name="$POSTGRES_DB" <<-'EOSQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'repuser') THEN
        CREATE ROLE repuser WITH LOGIN REPLICATION PASSWORD 'rep_pass';
    END IF;
END
$$;

GRANT CONNECT ON DATABASE :"db_name" TO repuser;
GRANT USAGE ON SCHEMA public TO repuser;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO repuser;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO repuser;
EOSQL
