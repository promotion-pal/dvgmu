#!/usr/bin/env bash
set +x
set -euo pipefail

cd "$(dirname "$0")/../.."
dc() { docker compose -p fesmu_local -f dev/docker-compose.yml "$@"; }

case "$*" in
  ""|"-seed"|"-seed -apply"|"-create-missing"|"-create-missing -apply") ;;
  *) echo "Запуск — bash services/facilities/seed-local.sh [-seed | -create-missing] [-apply]" >&2; exit 2 ;;
esac

umask 077
archive=$(mktemp -d "$HOME/facilities-rooms.XXXXXXXX")
printf 'Отчёт запуска — %s/rooms.json\n' "$archive"
trap 'rm -f -- "$archive/import-rooms"' EXIT
arch=$(docker version --format '{{.Server.Arch}}')
(
  cd apps/fesmu/api
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -o "$archive/import-rooms" ./cmd/import-rooms
)

portal_password=$(dc exec -T postgres printenv POSTGRES_PASSWORD)
facilities_password=$(dc exec -T facilities-db printenv POSTGRES_PASSWORD)
for password in "$portal_password" "$facilities_password"; do
  [[ "$password" =~ ^[a-zA-Z0-9._~-]+$ ]] || {
    echo 'Для нестандартных паролей используйте инструкцию с защищёнными DSN' >&2
    exit 1
  }
done
export ROOM_IMPORT_PORTAL_DSN="postgres://postgres:$portal_password@postgres:5432/fesmu_infrastructure?sslmode=disable"
export ROOM_IMPORT_FACILITIES_DSN="postgres://facilities:$facilities_password@facilities-db:5432/facilities?sslmode=disable"

dc run --rm --no-deps -T --user "$(id -u):$(id -g)" \
  -e ROOM_IMPORT_PORTAL_DSN -e ROOM_IMPORT_FACILITIES_DSN \
  -v "$archive:/archive" \
  -v "$PWD/apps/fesmu/web/src/widgets/infrastructure/model/building-1.json:/plan.json:ro" \
  --entrypoint /archive/import-rooms api -plan /plan.json -manifest /archive/rooms.json "$@" </dev/null
