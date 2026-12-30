#!/usr/bin/env bash
# Load an authoritative HR export, not a payslip. Example:
#   import-payroll.sh <mdm-postgres-container> appointments.csv [--apply]
set -euo pipefail
if [[ $# -lt 2 || $# -gt 3 || ( $# == 3 && $3 != --apply ) ]]; then
  echo "usage: $0 <mdm-postgres-container> <appointments.csv> [--apply]" >&2
  exit 2
fi
finish=ROLLBACK
if [[ ${3:-} == --apply ]]; then finish=COMMIT; fi
columns=source_key,user_uuid,ad_object_id,employee_number,organization,department,department_title,position,position_title
case "$(head -n 1 "$2" | tr -d '\r')" in
  "$columns") ;;
  "$columns,first_period,last_period,legacy_assignment") columns+=,first_period,last_period,legacy_assignment ;;
  *) echo "Проверьте заголовок кадрового CSV" >&2; exit 2 ;;
esac
# Use COPY via the client data stream. Never interpolate CSV cells into SQL.
docker exec -i "$1" sh -c 'exec psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh -v ON_ERROR_STOP=1 \
 -c 'BEGIN;
 CREATE TEMP TABLE hr_posts(
   source_key varchar(120) PRIMARY KEY CHECK(length(btrim(source_key))>0),
   user_uuid uuid, ad_object_id uuid, employee_number varchar(80) NOT NULL,
   organization text NOT NULL, department int NOT NULL, department_title text NOT NULL,
   position int NOT NULL, position_title text NOT NULL,
   first_period varchar(7), last_period varchar(7), legacy_assignment varchar(120)
 ) ON COMMIT DROP;' \
 -c "COPY hr_posts($columns) FROM STDIN WITH (FORMAT CSV, HEADER MATCH)" \
 -c "$(cat "$(dirname "$0")/import-payroll.sql")" -c "$finish" < "$2"
