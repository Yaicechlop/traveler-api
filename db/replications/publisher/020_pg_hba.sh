#!/usr/bin/env bash
set -euo pipefail

# Allow logical replication connections for repuser to the target database using SCRAM-SHA-256.
printf 'host "%s" repuser 0.0.0.0/0 scram-sha-256\n' "$POSTGRES_DB" >> "${PGDATA}/pg_hba.conf"
