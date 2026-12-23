#!/usr/bin/env bash

# Execute *.sql and *.sh scripts in a directory in one combined alphabetical order.
run_init_dir() {
  local dir="$1"
  [ -d "$dir" ] || return 0

  local f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    case "$f" in
      *.sql)
        echo "[orchestrate] Applying SQL: $f"
        psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$f"
        ;;
      *.sh)
        echo "[orchestrate] Running SH: $f"
        bash "$f"
        ;;
    esac
  done < <(find "$dir" -maxdepth 1 -type f \( -name "*.sql" -o -name "*.sh" \) | LC_ALL=C sort)
}

# Run inside a subshell function so sourcing this file never alters or terminates
# the PostgreSQL docker-entrypoint.sh shell.
orchestrate_init() (
  set -euo pipefail
  run_init_dir "/docker-entrypoint-migrations"
  run_init_dir "/docker-entrypoint-replications"
)

orchestrate_init
