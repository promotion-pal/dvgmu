#!/bin/sh
set -eu
[ -f /migrations/015.sql ] || exit 1
{
  cat <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(705162);
CREATE TABLE IF NOT EXISTS salaria_schema (version text PRIMARY KEY);
SQL
  for path in /migrations/*.sql; do
    version=$(basename "$path" .sql)
    printf '%s\n' "SELECT NOT EXISTS(SELECT FROM salaria_schema WHERE version='$version') AS pending \gset"
    printf '%s\n' '\if :pending'
    printf '%s\n' "\i $path"
    echo "INSERT INTO salaria_schema VALUES ('$version');"
    printf '%s\n' '\endif'
  done
  printf '%s\n' '\i /setup/roles.sql'
  echo 'COMMIT;'
} | psql -X -v ON_ERROR_STOP=1
