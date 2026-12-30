#!/usr/bin/env bash
set -euo pipefail
seed=services/mdm/db/migrations/user/00022_seed_staffing_employees.sql
db=${1:-dvgmu_devcore_mdm_db}
if [[ ! -f "$seed" ]]; then
  echo "Запустите из корня репозитория dormitory" >&2
  exit 1
fi
{
  cat <<'SQL'
BEGIN READ ONLY;
SELECT current_database(),max(version_id) FILTER (WHERE is_applied) AS version FROM goose_db_version_mdm;
WITH roster(source_row,source_key,department_name,sector_name,position_name,workload,employment_status,source_details) AS (
VALUES
SQL
  sed -n '/^INSERT INTO staffing_appointment_seed(/,/;$/ { /^    (/p; }' "$seed" | sed 's/;$/ /'
  cat <<'SQL'
)
SELECT count(*) AS source_rows, count(DISTINCT r.source_key) AS source_profiles,
 count(a.id) AS loaded_rows, count(DISTINCT e.user_id) AS linked_users,
 count(*) FILTER (WHERE a.id IS NULL) AS missing_rows,
 count(*) FILTER (WHERE role.user_id IS NULL) AS missing_employee_role,
 count(*) FILTER (WHERE a.id IS NOT NULL AND
 (a.employee_id IS DISTINCT FROM u.employee_id OR e.user_id IS DISTINCT FROM u.user_id
 OR a.source_details IS DISTINCT FROM r.source_details OR a.workload IS DISTINCT FROM r.workload
 OR p.name IS DISTINCT FROM r.position_name OR sec.name IS DISTINCT FROM r.sector_name
 OR d.name IS DISTINCT FROM r.department_name)) AS differences
FROM roster r
LEFT JOIN employee_seed_users u USING(source_key)
LEFT JOIN employee_appointments a USING(source_row)
LEFT JOIN employee_positions p ON p.id=a.position_id
LEFT JOIN employee_sectors sec ON sec.id=p.sector_id
LEFT JOIN employee_departments d ON d.id=sec.department_id
LEFT JOIN employees e ON e.id=a.employee_id
LEFT JOIN user_roles role ON role.user_id=e.user_id AND role.role=2;
ROLLBACK;
SQL
} | docker exec -i "$db" sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

