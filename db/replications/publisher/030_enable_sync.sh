#!/usr/bin/env bash
set -euo pipefail

# Persist synchronous standby configuration in postgresql.auto.conf.
# Do not reload config during initdb so the temporary init server never blocks
# waiting for db_sub; the setting takes effect when PostgreSQL starts normally.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -c "ALTER SYSTEM SET synchronous_standby_names = 'walreceiver';"
