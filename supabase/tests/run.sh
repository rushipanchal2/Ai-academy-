#!/usr/bin/env bash
# Usage: DATABASE_URL=postgres://... supabase/tests/run.sh
# Applies the platform stub, every migration + seed.sql + seeds/*.sql twice (idempotency), then every NN_*_test.sql.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$here/00_supabase_stub.sql"
for pass in 1 2; do
  for m in "$here"/../migrations/*.sql; do
    echo "apply (pass $pass): $(basename "$m")"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -1 -f "$m"
  done
  echo "seed (pass $pass)"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$here/../seed.sql"
  for s in "$here"/../seeds/*.sql; do
    [ -e "$s" ] || continue
    echo "seed (pass $pass): $(basename "$s")"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$s"
  done
done
for t in "$here"/[1-9]*_test.sql; do
  echo "test: $(basename "$t")"
  PGOPTIONS="-c client_min_messages=notice" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -o /dev/null -f "$t" 2>&1 | sed "s/^psql:[^ ]* NOTICE:  //"
done
