#!/bin/sh
# From the repository root, after building the local file service.
set -eu
name="tasks-render-$$"
pg=$(docker run --rm -d --name "$name" --network fesmu_local_default -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=temporary postgres:17)
renderer=""
cleanup() {
  if [ -n "$renderer" ]; then docker stop -t 2 "$renderer" >/dev/null; fi
  docker stop -t 2 "$pg" >/dev/null
}
trap cleanup EXIT
for i in $(seq 1 30); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$pg" createdb -U postgres file
renderer=$(docker run --rm -d --network fesmu_local_default -p 127.0.0.1::4000 -e DB_HOST="$name" -e DB_PORT=5432 -e DB_USER=postgres -e DB_PASSWORD=temporary -e DB_NAME=file -e DB_SSLMODE=disable -e DOCUMENT_RENDER_TOKEN=test -e GRPC_PORT=4000 -e STORAGE_BASE_PATH=/tmp/storage fesmu_local-file)
export TASKS_TEST_DSN="host=127.0.0.1 port=$(docker port "$pg" 5432/tcp | cut -d: -f2) dbname=postgres user=postgres password=temporary sslmode=disable"
export TASKS_TEST_RENDER_URL="http://127.0.0.1:$(docker port "$renderer" 4000/tcp | cut -d: -f2)"
curl -sS --retry 10 --retry-connrefused --retry-delay 1 --max-time 3 "$TASKS_TEST_RENDER_URL" >/dev/null
cd services/tasks
go test ./internal/service -count=1 -run '^TestAssignedDocumentPreparation$' -v
