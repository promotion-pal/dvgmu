#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
legacy_root="${LEGACY_DB_ROOT:-$repo_root}"
allow_empty="${ALLOW_EMPTY_DATABASES:-}"

declarations=(
  'dvgmu_mdm_db|dvgmu_mdm_pgdata|mdm|mdm_pgdata'
  'dvgmu_apps_ticket_db|dvgmu_tickets_pgdata|tickets|tickets_pgdata'
  'dvgmu_analytics_db|dvgmu_analytics_pgdata|analytics|analytics_pgdata'
  'dvgmu_dormitory_db|dvgmu_dormitory_pgdata|dormitory|dormitory_pgdata'
  'dvgmu_auth_db|dvgmu_auth_pgdata|auth|auth_pgdata'
  'dvgmu_file_db|dvgmu_file_pgdata|file|file_pgdata'
)
declare -a db_containers=() target_volumes=() source_types=() source_values=() needs_copy=() missing_sources=()

volume_has_data() {
  docker run --rm --entrypoint sh \
    --mount "type=volume,src=$1,dst=/data,readonly" \
    postgres:17 -ec 'test -s /data/PG_VERSION' >/dev/null 2>&1
}

source_has_data() {
  local kind="$1" source="$2"
  docker run --rm --entrypoint sh \
    --mount "type=$kind,src=$source,dst=/source,readonly" \
    postgres:17 -ec 'test -s /source/PG_VERSION' >/dev/null 2>&1
}

empty_allowed_for() {
  local service="$1"
  [[ "$allow_empty" == "1" || ",$allow_empty," == *",$service,"* ]]
}

index=0
for declaration in "${declarations[@]}"; do
  IFS='|' read -r container target service legacy_volume <<< "$declaration"
  db_containers[index]="$container"
  target_volumes[index]="$target"
  docker volume inspect "$target" >/dev/null 2>&1 || docker volume create "$target" >/dev/null

  if volume_has_data "$target"; then
    source_types[index]=""
    source_values[index]=""
    needs_copy[index]=0
    echo "$target уже содержит PostgreSQL data; оставляю её без изменений."
    index=$((index + 1))
    continue
  fi

  source_type=""
  source_value=""
  if docker inspect "$container" >/dev/null 2>&1; then
    mount="$(docker inspect "$container" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}|{{if eq .Type "volume"}}{{.Name}}{{else}}{{.Source}}{{end}}{{end}}{{end}}')"
    if [[ -n "$mount" ]]; then
      IFS='|' read -r source_type source_value <<< "$mount"
    fi
  fi

  if [[ -z "$source_type" ]] || ! source_has_data "$source_type" "$source_value"; then
    source_type=""
    source_value=""
    candidate="$legacy_root/services/$service/db/postgres"
    if [[ -s "$candidate/PG_VERSION" ]]; then
      source_type="bind"
      source_value="$candidate"
    elif [[ "$service" == "auth" ]] && docker volume inspect "$legacy_volume" >/dev/null 2>&1; then
      source_type="volume"
      source_value="$legacy_volume"
    fi
  fi

  if [[ -n "$source_type" ]] && source_has_data "$source_type" "$source_value"; then
    if [[ "$source_type" == "volume" && "$source_value" == "$target" ]]; then
      echo "Ошибка: $target является источником, но не содержит PG_VERSION." >&2
      exit 1
    fi
    source_types[index]="$source_type"
    source_values[index]="$source_value"
    needs_copy[index]=1
    echo "$container: подготовлен перенос $source_type:$source_value → $target."
  else
    source_types[index]=""
    source_values[index]=""
    needs_copy[index]=0
    missing_sources+=("$service")
    echo "$container: старый каталог с данными не найден."
  fi
  index=$((index + 1))
done

declare -a unexpected_missing=()
for service in "${missing_sources[@]}"; do
  if ! empty_allowed_for "$service"; then unexpected_missing+=("$service"); fi
done
if ((${#unexpected_missing[@]} > 0)); then
  printf '\nНе найдены источники данных для: %s. Ничего не переносил.\n' "${unexpected_missing[*]}" >&2
  echo "Если перечисленные БД действительно новые, задайте ALLOW_EMPTY_DATABASES=имя1,имя2. Для первого запуска всех новых БД используйте ALLOW_EMPTY_DATABASES=1. Если старый checkout в другом каталоге, укажите LEGACY_DB_ROOT=/путь/к/старому/репозиторию." >&2
  exit 1
fi

for i in "${!needs_copy[@]}"; do
  [[ "${needs_copy[i]}" == "1" ]] || continue
  container="${db_containers[i]}"
  if docker inspect "$container" >/dev/null 2>&1 && [[ "$(docker inspect "$container" --format '{{.State.Running}}')" == "true" ]]; then
    echo "Останавливаю $container для согласованного копирования PGDATA."
    docker stop "$container" >/dev/null
  fi
done

for i in "${!needs_copy[@]}"; do
  [[ "${needs_copy[i]}" == "1" ]] || continue
  target="${target_volumes[i]}"
  source_type="${source_types[i]}"
  source_value="${source_values[i]}"
  echo "Копирую данные $source_type:$source_value в Docker volume $target."
  docker run --rm --user root --entrypoint sh \
    --mount "type=$source_type,src=$source_value,dst=/source,readonly" \
    --mount "type=volume,src=$target,dst=/target" \
    postgres:17 -ec 'test -s /source/PG_VERSION; test ! -e /target/PG_VERSION; cp -a /source/. /target/; chown -R postgres:postgres /target; test -s /target/PG_VERSION'
done

echo "Готово. Выполните make prod-up, чтобы запустить сервисы на Docker volumes. Старые каталоги не удаляются."
