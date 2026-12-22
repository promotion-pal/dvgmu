#!/usr/bin/env bash
# Bind only the local AD mock's staff account. UUIDs in MDM vary between installations.
set -euo pipefail
cd "$(dirname "$0")"

staff=$(docker compose exec -T postgres psql -XAt -U postgres -d mdm -v ON_ERROR_STOP=1 -c "
  SELECT uuid FROM users
  WHERE ad_object_id='22222222-2222-2222-2222-222222222222' AND email='staff@fesmu.local'")
if [[ -z "$staff" ]]; then
  echo "Сначала создайте локальную учётную запись staff через make dev-seed." >&2
  exit 1
fi

docker compose exec -T salaria-db psql -X -U postgres -d fesmu_salaria -v ON_ERROR_STOP=1 -v staff="$staff" <<'SQL'
BEGIN;
INSERT INTO profiles VALUES (:'staff','Сотрудников Пётр') ON CONFLICT DO NOTHING;
INSERT INTO mappings VALUES
  ('portal-staff','main','nursing',:'staff'),
  ('portal-staff','second','it',:'staff')
ON CONFLICT DO NOTHING;
-- Mirror the two fixture appointments without sharing documents or personal permissions.
INSERT INTO expected_payroll_documents (unit,period,person,assignment,doc)
SELECT unit,period,'portal-staff',assignment,'portal-'||doc
FROM expected_payroll_documents WHERE person='person-a' AND period <= '2026-11'
ON CONFLICT DO NOTHING;
INSERT INTO payroll_analytics_grants VALUES
  (:'staff',1,NULL), (:'staff',2,'nursing'), (:'staff',2,'it')
ON CONFLICT DO NOTHING;
COMMIT;
SQL

docker compose run --rm --no-deps -T salaria-exchange portal-staff
