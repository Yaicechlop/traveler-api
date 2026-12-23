#!/usr/bin/env bash
set -euo pipefail

# Allow physical streaming replication connections for repuser using SCRAM-SHA-256.
# PostgreSQL's "all" database keyword does not match the "replication" pseudo-database.
HBA_FILE="${PGDATA}/pg_hba.conf"
HBA_RULE="host replication repuser 0.0.0.0/0 scram-sha-256"

if ! grep -Fqx "$HBA_RULE" "$HBA_FILE"; then
  printf '\n%s\n' "$HBA_RULE" >> "$HBA_FILE"
fi
