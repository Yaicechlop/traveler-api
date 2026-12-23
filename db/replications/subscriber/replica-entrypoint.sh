#!/usr/bin/env bash
set -euo pipefail

# Physical streaming standby entrypoint for PostgreSQL 17.
# Clones the primary cluster via pg_basebackup only when PGDATA is empty,
# then delegates startup to the official docker-entrypoint.sh.

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
PRIMARY_HOST="db"
PRIMARY_PORT="5432"
REP_USER="repuser"
REP_PASS="rep_pass"
MAX_ATTEMPTS=30
SLEEP_SECONDS=2

run_as_postgres() {
  if [ "$(id -u)" = "0" ]; then
    if command -v gosu >/dev/null 2>&1; then
      gosu postgres "$@"
    elif command -v su-exec >/dev/null 2>&1; then
      su-exec postgres "$@"
    else
      echo "[replica-entrypoint] ERROR: Neither gosu nor su-exec is available." >&2
      exit 1
    fi
  else
    "$@"
  fi
}

if [ ! -s "${PGDATA}/PG_VERSION" ]; then
  echo "[replica-entrypoint] PGDATA is empty; initializing physical standby from '${PRIMARY_HOST}:${PRIMARY_PORT}'..."

  mkdir -p "$PGDATA"
  if [ "$(id -u)" = "0" ]; then
    chown -R postgres:postgres "$PGDATA"
  fi
  chmod 0700 "$PGDATA"

  echo "[replica-entrypoint] Waiting for primary '${PRIMARY_HOST}:${PRIMARY_PORT}' to accept replication connections..."
  ready=false
  for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
    if run_as_postgres env PGCONNECT_TIMEOUT=5 \
      pg_isready -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -U "$REP_USER" >/dev/null 2>&1 \
      && run_as_postgres env PGPASSWORD="$REP_PASS" PGCONNECT_TIMEOUT=5 \
      psql "host=${PRIMARY_HOST} port=${PRIMARY_PORT} user=${REP_USER} dbname=replication replication=1" \
      -c "IDENTIFY_SYSTEM;" >/dev/null 2>&1; then
      echo "[replica-entrypoint] Primary '${PRIMARY_HOST}:${PRIMARY_PORT}' is ready for physical replication (attempt ${attempt}/${MAX_ATTEMPTS})."
      ready=true
      break
    fi

    echo "[replica-entrypoint] Primary not ready yet (attempt ${attempt}/${MAX_ATTEMPTS}); retrying in ${SLEEP_SECONDS}s..."
    sleep "$SLEEP_SECONDS"
  done

  if [ "$ready" != "true" ]; then
    echo "[replica-entrypoint] ERROR: Timed out waiting for primary '${PRIMARY_HOST}:${PRIMARY_PORT}' after ${MAX_ATTEMPTS} attempts." >&2
    exit 1
  fi

  # Remove any stray files in PGDATA so pg_basebackup starts with a clean target directory.
  find "$PGDATA" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
  if [ "$(id -u)" = "0" ]; then
    chown postgres:postgres "$PGDATA"
  fi
  chmod 0700 "$PGDATA"

  echo "[replica-entrypoint] Running pg_basebackup from '${PRIMARY_HOST}:${PRIMARY_PORT}'..."
  run_as_postgres env PGPASSWORD="$REP_PASS" PGCONNECT_TIMEOUT=5 \
    pg_basebackup \
    -h "$PRIMARY_HOST" \
    -p "$PRIMARY_PORT" \
    -U "$REP_USER" \
    -D "$PGDATA" \
    -Fp \
    -Xs \
    -P \
    -R

  # Strip inherited synchronous_standby_names from the primary's postgresql.auto.conf
  # and write a deterministic primary_conninfo with application_name=walreceiver.
  AUTO_CONF="${PGDATA}/postgresql.auto.conf"
  sed -i '/^synchronous_standby_names[[:space:]]*=/d' "$AUTO_CONF"
  sed -i '/^primary_conninfo[[:space:]]*=/d' "$AUTO_CONF"
  printf "primary_conninfo = 'host=%s port=%s user=%s password=%s application_name=walreceiver'\n" \
    "$PRIMARY_HOST" "$PRIMARY_PORT" "$REP_USER" "$REP_PASS" >> "$AUTO_CONF"

  # Ensure standby.signal and strict PGDATA permissions are set.
  run_as_postgres touch "${PGDATA}/standby.signal"
  if [ "$(id -u)" = "0" ]; then
    chown postgres:postgres "$AUTO_CONF"
  fi
  chmod 0600 "$AUTO_CONF"
  chmod 0700 "$PGDATA"

  echo "[replica-entrypoint] Base backup completed successfully."
else
  echo "[replica-entrypoint] Existing PGDATA detected; skipping pg_basebackup."
fi

# Guard against a duplicated leading 'postgres' argument when handing off to docker-entrypoint.sh.
if [ "${1:-}" = "postgres" ]; then
  shift
fi

exec docker-entrypoint.sh postgres "$@"
