#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
compose() {
  docker compose -p fesmu_tasks_demo -f ../../docker-compose.yml -f compose.yml "$@"
}
case "${1:-up}" in
  stop) compose down; exit ;;
  up) compose up -d --build --wait --wait-timeout 180 web ;;
  *) exit 2 ;;
esac
# Сервисы без healthcheck могут ещё выполнять миграции.
wait_query() {
  for ((i=0;i<60;i++)); do
    if compose exec -T "$1" psql -X -U postgres -d "$2" -Atc "SELECT $3" 2>/dev/null | grep -qx t; then
      return
    fi
    sleep 2
  done
  echo "Не дождались $2.$3" >&2
  compose logs --tail=20 mdm tasks
  exit 1
}
wait_query postgres mdm "to_regclass('students') IS NOT NULL AND to_regclass('user_roles') IS NOT NULL"
wait_query tasks-db tasks "to_regclass('queues_direction_idx') IS NOT NULL"
compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres mdm < people.sql
rooms=$(compose exec -T facilities-db psql -X -U facilities facilities -Atc "SELECT count(*) FROM sites WHERE id='test-campus'")
if [[ "$rooms" == 0 ]]; then
  compose exec -T facilities-db psql -X -v ON_ERROR_STOP=1 -U facilities facilities < ../../test-seed/facilities.sql
fi
compose exec -T tasks-db psql -X -v ON_ERROR_STOP=1 -v tasks_demo=1 -U postgres tasks < catalog.sql
echo 'Демо заявок http://127.0.0.1:19300/lk/tasks/my'
echo 'Вход и сценарии — dev/tasks/demo/README.md'
