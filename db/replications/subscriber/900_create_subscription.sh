#!/usr/bin/env bash
set -euo pipefail

# Create the logical replication subscription pointing to the publisher service 'db'.
CONNINFO="host=db port=5432 dbname=${POSTGRES_DB} user=repuser password=rep_pass"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v conninfo="$CONNINFO" <<-'EOSQL'
CREATE SUBSCRIPTION tp_sub
CONNECTION :'conninfo'
PUBLICATION tp_pub
WITH (
    create_slot = true,
    slot_name = 'tp_sub_slot',
    copy_data = true,
    enabled = true
);
EOSQL
