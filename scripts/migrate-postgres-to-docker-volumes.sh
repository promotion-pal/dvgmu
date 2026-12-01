#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
legacy_root="${LEGACY_DB_ROOT:-$repo_root}"
allow_empty="${ALLOW_EMPTY_DATABASES:-}"
dry_run="${DRY_RUN:-0}"
helper_image="${POSTGRES_HELPER_IMAGE:-postgres:17}"

# expected container | target volume | service | legacy container names | legacy volume names
# dvgmu_apps_mentor_db is deliberately excluded: it is a separate service/database.
declarations=(
  'dvgmu_mdm_db|dvgmu_mdm_pgdata|mdm|dvgmu_apps_mdm_db|'
  'dvgmu_apps_ticket_db|dvgmu_tickets_pgdata|tickets|dvgmu_apps_ticket_db|tickets_dvgmu_apps_ticket_pgdata'
  'dvgmu_analytics_db|dvgmu_analytics_pgdata|analytics|dvgmu_apps_analytic_db|analytics_dvgmu_apps_analytic_pgdata'
  'dvgmu_dormitory_db|dvgmu_dormitory_pgdata|dormitory|dvgmu_apps_dormitory_db|dormitory_dvgmu_dormitory_pgdata'
  'dvgmu_auth_db|dvgmu_auth_pgdata|auth|dvgmu_apps_auth_db|auth_dvgmu_apps_auth_pgdata'
  'dvgmu_file_db|dvgmu_file_pgdata|file|dvgmu_apps_file_db|file_dvgmu_file_pgdata'
)
declare -a db_containers=() target_volumes=() source_containers=() source_types=() source_values=() needs_copy=() target_exists=() missing_sources=()

volume_has_data() {
  docker run --rm --entrypoint sh \
    --mount "type=volume,src=$1,dst=/data,readonly" \
    "$helper_image" -ec 'test -s /data/PG_VERSION' >/dev/null 2>&1
}

source_has_data() {
  local kind="$1" source="$2"
  if [[ "$kind" == "bind" ]]; then
    # The host user may not have permission to read legacy PGDATA. Let Docker
    # check it through the mounted path, as the database container does.
    docker run --rm --entrypoint sh \
      --mount "type=bind,src=$source,dst=/source,readonly" \
      "$helper_image" -ec "test -s /source/PG_VERSION" >/dev/null 2>&1
    return
  fi
  if [[ "$kind" == "volume" ]]; then
    volume_has_data "$source"
    return
  fi
  return 1
}

empty_allowed_for() {
  local service="$1"
  [[ "$allow_empty" == "1" || ",$allow_empty," == *",$service,"* ]]
}

find_container_mount() {
  local name="$1" mount
  if ! docker inspect "$name" >/dev/null 2>&1; then return 1; fi
  mount="$(docker inspect "$name" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}|{{if eq .Type "volume"}}{{.Name}}{{else}}{{.Source}}{{end}}{{end}}{{end}}')"
  [[ -n "$mount" ]] || return 1
  printf '%s|%s\n' "$name" "$mount"
}

index=0
for declaration in "${declarations[@]}"; do
  IFS='|' read -r container target service legacy_containers legacy_volumes <<< "$declaration"
  db_containers[index]="$container"
  target_volumes[index]="$target"
  source_containers[index]=""
  target_exists[index]=0
  source_type=""
  source_value=""
  source_container=""

  if docker volume inspect "$target" >/dev/null 2>&1; then
    target_exists[index]=1
    if volume_has_data "$target"; then
      source_types[index]=""
      source_values[index]=""
      needs_copy[index]=0
      echo "$service: целевой volume $target уже содержит данные, оставляю его без изменений."
      index=$((index + 1))
      continue
    fi
  fi

  candidates="$container"
  if [[ -n "$legacy_containers" ]]; then candidates+=",$legacy_containers"; fi
  IFS=',' read -ra candidate_names <<< "$candidates"
  for candidate_name in "${candidate_names[@]}"; do
    if mount_info="$(find_container_mount "$candidate_name")"; then
      IFS='|' read -r source_container source_type source_value <<< "$mount_info"
      if source_has_data "$source_type" "$source_value"; then break; fi
      source_container=""
      source_type=""
      source_value=""
    fi
  done

  # Older MDM checkouts used either services/mdm/db or services/mdm/db/postgres.
  if [[ -z "$source_type" ]]; then
    for candidate in "$legacy_root/services/$service/db/postgres" "$legacy_root/services/$service/db"; do
      if [[ -s "$candidate/PG_VERSION" ]]; then
        source_type="bind"
        source_value="$candidate"
        break
      fi
    done
  fi

  # Some services have a compose-managed legacy volume but no container anymore.
  if [[ -z "$source_type" && -n "$legacy_volumes" ]]; then
    IFS=',' read -ra candidate_volumes <<< "$legacy_volumes"
    for candidate_volume in "${candidate_volumes[@]}"; do
      if docker volume inspect "$candidate_volume" >/dev/null 2>&1 && volume_has_data "$candidate_volume"; then
        source_type="volume"
        source_value="$candidate_volume"
        break
      fi
    done
  fi

  if [[ -n "$source_type" ]] && source_has_data "$source_type" "$source_value"; then
    if [[ "$source_type" == "volume" && "$source_value" == "$target" ]]; then
      echo "Ошибка: $target не содержит PG_VERSION и не может быть источником." >&2
      exit 1
    fi
    source_containers[index]="$source_container"
    source_types[index]="$source_type"
    source_values[index]="$source_value"
    needs_copy[index]=1
    echo "$service: источник $source_type:$source_value → целевой volume $target."
  else
    source_containers[index]=""
    source_types[index]=""
    source_values[index]=""
    needs_copy[index]=0
    missing_sources+=("$service")
    echo "$service: источник данных не найден."
  fi
  index=$((index + 1))
done

declare -a unexpected_missing=()
for service in "${missing_sources[@]}"; do
  if ! empty_allowed_for "$service"; then unexpected_missing+=("$service"); fi
done
if ((${#unexpected_missing[@]} > 0)); then
  printf '\nНе найдены источники данных для: %s. Ничего не переносил.\n' "${unexpected_missing[*]}" >&2
  echo "Сначала проверьте список источников командой: make prod-db-volumes-plan" >&2
  echo "Если это действительно новые БД, разрешите пустыми только их: ALLOW_EMPTY_DATABASES=имя1,имя2 make prod-up" >&2
  exit 1
fi

if [[ "$dry_run" == "1" ]]; then
  echo "План проверен. DRY_RUN=1: контейнеры не останавливались, данные не копировались."
  exit 0
fi

for i in "${!needs_copy[@]}"; do
  [[ "${needs_copy[i]}" == "1" ]] || continue
  target="${target_volumes[i]}"
  if [[ "${target_exists[i]}" != "1" ]]; then
    docker volume create "$target" >/dev/null
    target_exists[i]=1
  fi
  container="${source_containers[i]}"
  if [[ -n "$container" ]] && [[ "$(docker inspect "$container" --format '{{.State.Running}}')" == "true" ]]; then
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
    "$helper_image" -ec 'test -s /source/PG_VERSION; test ! -e /target/PG_VERSION; cp -a /source/. /target/; chown -R postgres:postgres /target; test -s /target/PG_VERSION'
done

echo "Перенос выполнен. Теперь запустите make prod-up; старые источники не удалялись."
