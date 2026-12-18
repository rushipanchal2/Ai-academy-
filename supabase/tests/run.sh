#!/usr/bin/env bash
# Usage: DATABASE_URL=postgres://... supabase/tests/run.sh
# Applies the platform stub, every migration twice (idempotency), then RLS tests.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PGOPTIONS="-c client_min_messages=warning"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$here/00_supabase_stub.sql"
for pass in 1 2; do
  for m in "$here"/../migrations/*.sql; do
    echo "apply (pass $pass): $(basename "$m")"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -1 -f "$m"
  done
done
PGOPTIONS="-c client_min_messages=notice" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -o /dev/null -f "$here/10_rls_test.sql" 2>&1 | sed "s/^psql:[^ ]* NOTICE:  //"
