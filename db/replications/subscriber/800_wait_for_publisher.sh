#!/usr/bin/env bash
set -euo pipefail

# Poll the publisher until repuser can connect and publication tp_pub exists.
MAX_ATTEMPTS=30
SLEEP_SECONDS=2

export PGPASSWORD="rep_pass"
export PGCONNECT_TIMEOUT=5

echo "Waiting for publisher 'db' and publication 'tp_pub' to be ready..."

for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
  pub_ready=$(
    psql \
      -h db \
      -p 5432 \
      -U repuser \
      -d "$POSTGRES_DB" \
      -tA \
      -c "SELECT 1 FROM pg_publication WHERE pubname = 'tp_pub';" \
      2>/dev/null || true
  )

  if [ "$pub_ready" = "1" ]; then
    echo "Publisher 'db' and publication 'tp_pub' are ready (attempt ${attempt}/${MAX_ATTEMPTS})."
    exit 0
  fi

  echo "Publisher or publication 'tp_pub' not ready yet (attempt ${attempt}/${MAX_ATTEMPTS}); retrying in ${SLEEP_SECONDS}s..."
  sleep "$SLEEP_SECONDS"
done

echo "ERROR: Timed out waiting for publisher 'db' and publication 'tp_pub' after ${MAX_ATTEMPTS} attempts." >&2
exit 1
