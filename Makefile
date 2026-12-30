GREEN := $(shell tput setaf 2 2>/dev/null)
CYAN  := $(shell tput setaf 6 2>/dev/null)
NC    := $(shell tput sgr0 2>/dev/null)

GENERATED := packages/go packages/ts
TICKETS_COMPOSE := docker compose --env-file .env -f services/tickets/docker-compose.dev.yml
TEST_COMPOSE := docker compose --env-file .env -f services/test/docker-compose.dev.yml
MDM_COMPOSE := docker compose --env-file .env -f services/mdm/docker-compose.dev.yml
AUTH_COMPOSE := docker compose --env-file .env -f services/auth/docker-compose.dev.yml
GATEWAY_COMPOSE := docker compose --env-file .env -f services/api-gateway/docker-compose.dev.yml
DORMITORY_COMPOSE := docker compose --env-file .env -f services/dormitory/docker-compose.dev.yml
FILE_COMPOSE := docker compose --env-file .env -f services/file/docker-compose.dev.yml
ANALYTICS_COMPOSE := docker compose --env-file .env -f services/analytics/docker-compose.dev.yml
CONTROL_COMPOSE := docker compose --env-file .env -f services/control/docker-compose.dev.yml
PURCHASE_COMPOSE := docker compose --env-file .env -f services/purchase/docker-compose.dev.yml
FACILITIES_COMPOSE := docker compose --env-file .env -f services/facilities/docker-compose.dev.yml
SCHEDULA_COMPOSE := docker compose --env-file .env -f services/schedula/docker-compose.dev.yml
SALARIA_COMPOSE := docker compose --env-file .env --project-name dvgmu-dev-salaria -f services/salaria/docker-compose.yml -f services/salaria/docker-compose.dev.yml
TASKS_COMPOSE := docker compose --env-file .env -f services/tasks/docker-compose.dev.yml
PROD_COMPOSE := docker compose --env-file .env
MDM_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-mdm -f services/mdm/docker-compose.yml
FACILITIES_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-facilities -f services/facilities/docker-compose.yml
SCHEDULA_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-schedula -f services/schedula/docker-compose.yml
SALARIA_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-salaria -f services/salaria/docker-compose.yml
TASKS_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-tasks -f services/tasks/docker-compose.yml
TEST_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-test -f services/test/docker-compose.yml
TICKETS_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-tickets -f services/tickets/docker-compose.yml
ANALYTICS_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-analytics -f services/analytics/docker-compose.yml
DORMITORY_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-dormitory -f services/dormitory/docker-compose.yml
FILE_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-file -f services/file/docker-compose.yml
CONTROL_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-control -f services/control/docker-compose.yml
AUTH_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-auth -f services/auth/docker-compose.yml
PURCHASE_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-purchase -f services/purchase/docker-compose.yml
NOTIFICATION_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-notification -f services/notification/docker-compose.yml
GATEWAY_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-gateway -f services/api-gateway/docker-compose.yml
LK_PROD_COMPOSE := $(PROD_COMPOSE) --project-name dvgmu-devcore-lk -f apps/lk/docker-compose.yml
PANEL_COMPOSE := docker compose -f apps/panel/plane-app/docker-compose.yaml --env-file apps/panel/plane-app/plane.env
PANEL_TRAEFIK_COMPOSE := docker compose -f apps/panel/plane-app/docker-compose.yaml -f apps/panel/plane-app/docker-compose.traefik.yaml --env-file apps/panel/plane-app/plane.env --env-file apps/panel/plane-app/plane.prod.env

.PHONY: help proto dev dev-stop dev-reset prod-up prod-down prod-reset update lk-prod-up lk-prod-down set-admin set-login set-admin-dev set-login-dev panel-up panel-prod-up panel-down panel-prod-down panel-logs panel-ps tickets-migrate-diff tickets-migrate-lint tickets-migrate-status mdm-migrate-diff mdm-migrate-lint mdm-migrate-status dormitory-migrate-status purchase-dev purchase-dev-stop purchase-migrate-status

help:
	@printf '%s\n' \
	  'Команды проекта:' \
	  '' \
	  '  Разработка:' \
	  '    make dev                    Запустить сервисы и портал в dev-режиме' \
	  '    make dev-stop               Остановить dev-сервисы' \
	  '    make dev-reset              Удалить dev-контейнеры, данные и образы' \
	  '' \
	  '  Production:' \
	  '    make prod-up                Запустить изолированный стек dev.core из .env' \
	  '    make prod-down              Остановить production-сервисы' \
	  '    make prod-reset             Сбросить production-БД и пересоздать сервисы' \
	  '    make update                 Обновить Git и перезапустить production' \
	  '    make lk-prod-up             Запустить production-портал' \
	  '    make lk-prod-down           Остановить production-портал' \
	  '' \
	  '  Пользователи:' \
	  '    make set-admin              Назначить администратора в production MDM' \
	  '    make set-login              Задать пароль пользователю production' \
	  '    make set-admin-dev          Назначить администратора в dev MDM' \
	  '    make set-login-dev          Задать пароль пользователю dev' \
	  '' \
	  '  Панель Plane:' \
	  '    make panel-up               Запустить Plane локально' \
	  '    make panel-prod-up          Запустить Plane в production' \
	  '    make panel-down             Остановить локальную Plane' \
	  '    make panel-prod-down        Остановить production Plane' \
	  '    make panel-logs             Показать логи Plane' \
	  '    make panel-ps               Показать состояние Plane' \
	  '' \
	  '  Миграции и protobuf:' \
	  '    make tickets-migrate-diff   Создать миграцию Tickets' \
	  '    make tickets-migrate-lint   Проверить миграции Tickets' \
	  '    make tickets-migrate-status Показать статус миграций Tickets' \
	  '    make mdm-migrate-diff       Создать миграцию MDM' \
	  '    make mdm-migrate-lint       Проверить миграции MDM' \
	  '    make mdm-migrate-status     Показать статус миграций MDM' \
	  '    make dormitory-migrate-status Показать статус миграций Dormitory' \
	  '    make proto                  Пересобрать protobuf-контракты'

dev:
	@docker network inspect dvgmu-dev >/dev/null 2>&1 || docker network create dvgmu-dev >/dev/null
	@$(TICKETS_COMPOSE) up -d --build
	@$(ANALYTICS_COMPOSE) up -d --build
	@$(MDM_COMPOSE) up -d --build
	@$(TEST_COMPOSE) up -d --build
	@$(AUTH_COMPOSE) up -d --build
	@$(PURCHASE_COMPOSE) up -d --build
	@$(FACILITIES_COMPOSE) up -d --build
	@$(SCHEDULA_COMPOSE) up -d --build
	@$(TASKS_COMPOSE) up -d --build
	@if [ -n "$$SALARIA_DB_PASSWORD" ] || grep -Eq '^SALARIA_DB_PASSWORD=.+$$' .env; then $(SALARIA_COMPOSE) up -d --build; fi
	@$(GATEWAY_COMPOSE) up -d --build
	@$(DORMITORY_COMPOSE) up -d --build
	@$(FILE_COMPOSE) up -d --build
	@$(CONTROL_COMPOSE) up -d --build
	@pnpm --dir apps/lk dev

dev-stop:
	@$(TICKETS_COMPOSE) down
	@$(ANALYTICS_COMPOSE) down
	@$(MDM_COMPOSE) down
	@$(TEST_COMPOSE) down
	@$(AUTH_COMPOSE) down
	@$(GATEWAY_COMPOSE) down
	@$(PURCHASE_COMPOSE) down
	@$(SCHEDULA_COMPOSE) down
	@$(TASKS_COMPOSE) down
	@if [ -n "$$SALARIA_DB_PASSWORD" ] || grep -Eq '^SALARIA_DB_PASSWORD=.+$$' .env; then $(SALARIA_COMPOSE) down; fi
	@$(FACILITIES_COMPOSE) down
	@$(DORMITORY_COMPOSE) down
	@$(FILE_COMPOSE) down
	@$(CONTROL_COMPOSE) down

dev-reset:
	@echo "Удаляю dev-контейнеры, БД, файлы и собранные образы DVGМУ."
	@$(TICKETS_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(ANALYTICS_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(MDM_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(TEST_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(AUTH_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(PURCHASE_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(GATEWAY_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(DORMITORY_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(FILE_COMPOSE) down --volumes --rmi local --remove-orphans
	@$(CONTROL_COMPOSE) down --volumes --rmi local --remove-orphans
	@docker network rm dvgmu-dev >/dev/null 2>&1 || true

prod-up:
	@test -f .env || (echo "Нет .env. Создай его из .env.example и заполни секреты." >&2; exit 1)
	@grep -qx 'APP_DOMAIN=core.fesmu.ru' .env || (echo "prod-up запускается только с APP_DOMAIN=core.fesmu.ru; проверь .env." >&2; exit 1)
	@if grep -Eq '=(password|replace-with-)' .env; then echo "В .env остались примерные пароли или токены; замени их перед запуском." >&2; exit 1; fi
	@docker network inspect traefik-network >/dev/null 2>&1 || (echo "External Docker network traefik-network is missing. Start Traefik or create its network first." >&2; exit 1)
	@docker network inspect dvgmu-devcore-backend >/dev/null 2>&1 || docker network create dvgmu-devcore-backend
	@$(MDM_PROD_COMPOSE) up -d --build
	@$(FACILITIES_PROD_COMPOSE) up -d --build
	@$(SCHEDULA_PROD_COMPOSE) up -d --build
	@$(TASKS_PROD_COMPOSE) up -d --build
	@if [ -n "$$SALARIA_DB_PASSWORD" ] || grep -Eq '^SALARIA_DB_PASSWORD=.+$$' .env; then $(SALARIA_PROD_COMPOSE) up -d --build; fi
	@$(TEST_PROD_COMPOSE) up -d --build
	@$(TICKETS_PROD_COMPOSE) up -d --build
	@$(ANALYTICS_PROD_COMPOSE) up -d --build
	@$(DORMITORY_PROD_COMPOSE) up -d --build
	@$(FILE_PROD_COMPOSE) up -d --build
	@$(CONTROL_PROD_COMPOSE) up -d --build
	@$(AUTH_PROD_COMPOSE) up -d --build
	@$(PURCHASE_PROD_COMPOSE) up -d --build
	@$(NOTIFICATION_PROD_COMPOSE) up -d --build
	@$(GATEWAY_PROD_COMPOSE) up -d --build
	@$(LK_PROD_COMPOSE) up -d --build

update:
	@git pull --ff-only
	@$(MAKE) prod-up

prod-down:
	@$(LK_PROD_COMPOSE) down
	@$(GATEWAY_PROD_COMPOSE) down
	@$(NOTIFICATION_PROD_COMPOSE) down
	@$(SCHEDULA_PROD_COMPOSE) down
	@$(TASKS_PROD_COMPOSE) down
	@if [ -n "$$SALARIA_DB_PASSWORD" ] || grep -Eq '^SALARIA_DB_PASSWORD=.+$$' .env; then $(SALARIA_PROD_COMPOSE) down; fi
	@$(FACILITIES_PROD_COMPOSE) down
	@$(PURCHASE_PROD_COMPOSE) down
	@$(AUTH_PROD_COMPOSE) down
	@$(TEST_PROD_COMPOSE) down
	@$(TICKETS_PROD_COMPOSE) down
	@$(ANALYTICS_PROD_COMPOSE) down
	@$(DORMITORY_PROD_COMPOSE) down
	@$(FILE_PROD_COMPOSE) down
	@$(CONTROL_PROD_COMPOSE) down
	@$(MDM_PROD_COMPOSE) down

prod-reset:
	@printf "Сброс удалит только новые production БД и пересоздаст сервисы. Legacy dvgmu_apps_* volumes, старый MDM bind-каталог и загруженные файлы останутся.\nВведите RESET для продолжения: "
	@read -r confirmation; if [ "$$confirmation" != "RESET" ]; then echo "Сброс отменён."; exit 1; fi
	@for container in dvgmu_devcore_lk dvgmu_devcore_api_gateway dvgmu_auth_prod dvgmu_auth_db_prod dvgmu_devcore_test_api dvgmu_devcore_test_db dvgmu_devcore_ticket_api dvgmu_devcore_ticket_db dvgmu_devcore_analytics_api dvgmu_devcore_analytics_db dvgmu_devcore_dormitory_api dvgmu_devcore_dormitory_db dvgmu_devcore_file_api dvgmu_devcore_file_db dvgmu_devcore_mdm_api dvgmu_devcore_mdm_db dvgmu_devcore_purchase_api dvgmu_devcore_purchase_db dvgmu_devcore_control_api dvgmu_devcore_control_db dvgmu_devcore_facilities_api dvgmu_devcore_facilities_db dvgmu_devcore_schedula_api dvgmu_devcore_schedula_db dvgmu_devcore_tasks_api dvgmu_devcore_tasks_db; do docker rm -f "$$container" >/dev/null 2>&1 || true; done
	@for volume in dvgmu_devcore_mdm_pgdata dvgmu_devcore_tickets_pgdata dvgmu_devcore_analytics_pgdata dvgmu_devcore_dormitory_pgdata dvgmu_devcore_auth_pgdata dvgmu_devcore_file_pgdata dvgmu_devcore_test_pgdata dvgmu_devcore_purchase_pgdata dvgmu_devcore_control_pgdata dvgmu_devcore_facilities_pgdata dvgmu_devcore_schedula_pgdata dvgmu_devcore_tasks_pgdata; do if docker volume inspect "$$volume" >/dev/null 2>&1; then docker volume rm "$$volume"; fi; done
	@$(MAKE) prod-up
lk-prod-up:
	@test -f .env || (echo "Нет .env. Создай его из .env.example и заполни секреты." >&2; exit 1)
	@grep -qx 'APP_DOMAIN=core.fesmu.ru' .env || (echo "lk-prod-up запускается только с APP_DOMAIN=core.fesmu.ru; проверь .env." >&2; exit 1)
	@if grep -Eq '=(password|replace-with-)' .env; then echo "В .env остались примерные пароли или токены; замени их перед запуском." >&2; exit 1; fi
	@docker network inspect traefik-network >/dev/null 2>&1 || (echo "External Docker network traefik-network is missing. Start Traefik or create its network first." >&2; exit 1)
	@$(LK_PROD_COMPOSE) up -d --build

lk-prod-down:
	@$(LK_PROD_COMPOSE) down

set-admin:
	@docker exec -it dvgmu_devcore_mdm_api ./mdm-set-admin --config=config/prod.yaml

set-login:
	@bash -c '\
		set -euo pipefail; \
		read -r -p "ID пользователя MDM: " mdm_user_id; \
		read -r -s -p "Пароль: " password; printf "\\n"; \
		read -r -s -p "Повторите пароль: " password_confirmation; printf "\\n"; \
		if [[ "$$password" != "$$password_confirmation" ]]; then echo "Пароли не совпадают." >&2; exit 1; fi; \
		printf "%s\\n%s\\n" "$$mdm_user_id" "$$password" | docker exec -i dvgmu_auth_prod ./auth-set-login; \
		unset password password_confirmation'

set-admin-dev:
	@$(MDM_COMPOSE) exec dvgmu_mdm_api ./mdm-set-admin --config=config/local.yaml

set-login-dev:
	@bash -c '\
		set -euo pipefail; \
		read -r -p "ID пользователя MDM: " mdm_user_id; \
		read -r -s -p "Пароль: " password; printf "\\n"; \
		read -r -s -p "Повторите пароль: " password_confirmation; printf "\\n"; \
		if [[ "$$password" != "$$password_confirmation" ]]; then echo "Пароли не совпадают." >&2; exit 1; fi; \
		printf "%s\\n%s\\n" "$$mdm_user_id" "$$password" | $(AUTH_COMPOSE) exec -T dvgmu_auth ./auth-set-login; \
		unset password password_confirmation'

panel-up:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env. Copy plane.env.example and configure it first." >&2; exit 1)
	@$(PANEL_COMPOSE) up -d --build

panel-prod-up:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env." >&2; exit 1)
	@test -f apps/panel/plane-app/plane.prod.env || (echo "Missing apps/panel/plane-app/plane.prod.env. Copy plane.prod.env.example and configure it first." >&2; exit 1)
	@docker network inspect traefik-network >/dev/null 2>&1 || (echo "External Docker network traefik-network is missing. Start Traefik or create its network first." >&2; exit 1)
	@$(PANEL_TRAEFIK_COMPOSE) up -d --build

panel-down:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env." >&2; exit 1)
	@$(PANEL_COMPOSE) down

panel-prod-down:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env." >&2; exit 1)
	@test -f apps/panel/plane-app/plane.prod.env || (echo "Missing apps/panel/plane-app/plane.prod.env." >&2; exit 1)
	@$(PANEL_TRAEFIK_COMPOSE) down

panel-logs:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env." >&2; exit 1)
	@$(PANEL_COMPOSE) logs -f

panel-ps:
	@test -f apps/panel/plane-app/plane.env || (echo "Missing apps/panel/plane-app/plane.env." >&2; exit 1)
	@$(PANEL_COMPOSE) ps

tickets-migrate-diff:
	@cd services/tickets && atlas migrate diff --env gorm

tickets-migrate-lint:
	@cd services/tickets && atlas migrate lint --env gorm --latest 1

tickets-migrate-status:
	@cd services/tickets && atlas migrate status --env gorm

mdm-migrate-diff:
	@cd services/mdm && atlas migrate diff --env gorm

mdm-migrate-lint:
	@cd services/mdm && atlas migrate lint --env gorm --latest 1

mdm-migrate-status:
	@cd services/mdm && atlas migrate status --env gorm

dormitory-migrate-status:
	@$(DORMITORY_COMPOSE) exec -T dvgmu_dormitory_db sh -lc 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -c "SELECT version_id, is_applied, tstamp FROM goose_db_version_dormitory ORDER BY id;"'

proto:
	@echo "$(CYAN)📝  Generating protobuf with Buf...$(NC)"
	@mkdir -p $(GENERATED)
	@find $(GENERATED) \( -name '*.pb.go' -o -name '*.connect.go' -o -name '*_pb.ts' \) -not -path '*/node_modules/*' -delete
	@find $(GENERATED) -type d -empty -not -path '*/node_modules/*' -delete
	@PATH="$(CURDIR)/node_modules/.bin:$$PATH" buf generate
	@echo "$(GREEN)✅  Done!$(NC)"
