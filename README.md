# DVGМУ

Монорепозиторий включает личный кабинет (`apps/lk`), API Gateway, Auth, MDM, Tickets, Test, Analytics, Dormitory, File и Control для контента клиники; сервисы написаны на Go, контракты хранятся в protobuf.

## Требования

- Docker Compose
- Node.js и pnpm (версия из `package.json`)
- Go
- Buf CLI для генерации protobuf
- Atlas CLI для команд миграций

## Первичная настройка локальной среды

```sh
cp .env.example .env
pnpm install
```

`.env` читается production-командами `make prod-*`. Новый стек запускается с отдельным Compose-проектом `dvgmu-prod`, а `make prod-up` проверяет `APP_DOMAIN=dev.core.fesmu.ru` перед запуском. На сервере с работающим `api.mentor` не перезаписывай существующий `.env` шаблоном: сохрани его секреты, поменяй настройки для нового стека и запускай только `make prod-up`. Запущенный контейнер `api-gateway` не перечитывает изменённый env-файл.

## Основные команды Make

| Команда | Действие |
| --- | --- |
| `make dev` | Собирает и запускает Postgres, Tickets, Test, Analytics, MDM, Dormitory, File, Control, Auth и API Gateway в Docker, затем запускает Vite. Фронтенд доступен на `http://localhost:5173`; только Gateway опубликован локально на `127.0.0.1:4052`. Backend-сервисы и PostgreSQL доступны только внутри Docker-сети `dvgmu-dev`. |
| `make dev-stop` | Останавливает локальные контейнеры. Данные Postgres сохраняются в Docker volumes. |
| `make dev-reset` | Удаляет dev-контейнеры, volumes БД и файлов, локально собранные образы и сеть `dvgmu-dev`; затем `make dev` создаёт чистое окружение. |
| `make prod-up` | Собирает и запускает изолированный стек `dev.core.fesmu.ru` из `.env` в отдельном Compose-проекте `dvgmu-prod`: отдельные Auth, базы и volumes; `api.mentor.fesmu.ru` остаётся в Compose-проекте `api-gateway`. Перед запуском проверяется домен `dev.core.fesmu.ru`. |
| `make prod-down` | Останавливает production сервисы без удаления данных Postgres. |
| `make prod-reset` | Безвозвратно удаляет production-контейнеры, PostgreSQL volumes этого проекта, настроенный каталог файлов и локальные образы приложения; затем `make prod-up` создаёт чистое окружение. Посторонние и legacy volumes, а также внешние сети сохраняются. |
| `make lk-prod-up` / `make lk-prod-down` | Отдельно запускает или останавливает LK за Traefik, если backend уже поднят. |
| `make set-admin` | Интерактивно создаёт администратора в новой production-базе MDM; спрашивает имя, фамилию, необязательное отчество и email. Старую базу не использует. |
| `make set-login` | Задаёт пароль существующему активному MDM ID; email для входа берётся из MDM, пароль вводится скрыто и хранится только в виде bcrypt-хэша в Auth. |
| `make set-admin-dev` | Создаёт администратора в локальной dev-базе MDM. Запусти после `make dev`. |
| `make set-login-dev` | Задаёт пароль локальному активному MDM ID для входа через dev Auth. Запусти после `make set-admin-dev`. |
| `make panel-up` | Запускает Plane локально с публикацией портов 80/443; настройки и секреты — в `apps/panel/plane-app/plane.env`. |
| `make panel-prod-up` | Запускает Plane за существующим Traefik на `mentor.fesmu.ru`; требует `plane.env`, `plane.prod.env` и внешнюю Docker-сеть `traefik-network`. |
| `make panel-down` / `make panel-prod-down` | Останавливает локальный или Traefik-вариант Plane, сохраняя Docker volumes. |
| `make panel-ps` / `make panel-logs` | Показывает состояние контейнеров или следит за логами Plane. |
| `make proto` | Генерирует Go и TypeScript код из protobuf-контрактов сервисов в `packages/go` и `packages/ts`. |
| `make tickets-migrate-status` | Показывает состояние миграций Atlas. |
| `make tickets-migrate-diff` | Создаёт миграцию на основе Go-моделей. |
| `make tickets-migrate-lint` | Проверяет последние миграции. |
| `make mdm-migrate-status` | Показывает состояние миграций MDM. |
| `make mdm-migrate-diff` | Создаёт миграцию MDM на основе Go-моделей. |
| `make mdm-migrate-lint` | Проверяет последние миграции MDM. |
| `make dormitory-migrate-status` | Показывает применённые версии Goose из таблицы Dormitory внутри контейнера БД. |
| Analytics применяет Goose-миграции автоматически при запуске сервиса. |

Для локальной разработки сервис использует настройки `services/tickets/config/local.yaml`; значения подключения к Postgres можно менять через `.env`.

Полный перечень параметров находится в [`.env.example`](.env.example). У каждого сервиса своя PostgreSQL база и свой набор переменных подключения: `*_DB_HOST`, `*_DB_USER`, `*_DB_PASSWORD` и `*_DB_NAME` (у Tasks используется префикс `TASKS_POSTGRES_`). Базы доступны внутри Docker-сети на порту `5432` и не публикуются на хост. `API_INTERNAL_PORT` задаёт общий порт backend API внутри Docker-сетей (по умолчанию `4000`).

Переменные `*_DB_USER`, `*_DB_PASSWORD` и `*_DB_NAME` инициализируют базу соответствующего сервиса только при первом запуске на пустом data volume. Изменение `.env` не переименовывает существующую SQL-базу и не меняет уже сохранённые в ней данные и учётные данные; для существующих volumes значения приложения должны соответствовать реально созданной базе.

Миграционные команды выполняются из `services/tickets` и требуют установленного Atlas CLI. Для проверки production Compose:

```sh
docker compose -f services/tickets/docker-compose.yml config
```

Auth выбирает способ проверки по типу входа. Студенты входят по email или номеру зачётной книжки, пароль проверяется по bcrypt-хэшу в `auth_identities`. Сотрудники входят по email и проверяются через AD FS WS-Trust. Для пользователя с обеими ролями вход по зачётной книжке остаётся внутренним, а вход по email проходит через AD FS. Профиль, роли и permissions Auth загружает из MDM. В `docker-compose.dev.yml` вместо AD FS включена локальная заглушка с паролем `local-only-adfs-pass`; production Compose принудительно использует WS-Trust, требует HTTPS URL AD FS и Relying Party ID. Сотрудники меняют доменный пароль через штатный AD-процесс, студенты — в профиле LK. Для начального доступа создай MDM-профиль командой `make set-admin`, затем привяжи пароль через `make set-login`. Настройки БД и upstream-адреса Gateway находятся в `.env.example`.

## Архитектура API

```text
Браузер → API Gateway → Auth / MDM / Tickets / Test / Analytics / Dormitory / File
                          Auth → MDM
                    Tickets → MDM
                        Test → MDM (права управления тестами и группа студента)
                 Dormitory → MDM (проверка permission)
                      File → MDM (данные студента для справки)
```

- Браузер обращается к единому Gateway. При `VERSION=dev` используется `http://localhost:4052`, при `VERSION=prod` — текущий домен сайта; маршруты `/api/auth/*`, `/api/mdm/*`, `/api/tickets/*`, `/api/test/*`, `/api/analytics/*`, `/api/dormitory/*` и `/api/file/*` направляются в соответствующие сервисы.
- Вход выполняет Auth. Email и профиль пользователя берутся из MDM; Auth хранит MDM ID, subject и bcrypt-хэш пароля, проверяет пароль и подписывает JWT.
- Gateway проверяет подпись, issuer и срок JWT. Он удаляет входящие identity-заголовки клиента и сам добавляет проверенные ID, роли, permissions и межсервисный секрет.
- Tickets получает ID из доверенного заголовка Gateway, проверяет `TASK_READ` или `TASK_CREATE` через MDM и сохраняет задачу с владельцем. ID пользователя в protobuf-запросе больше не передаётся.
- Test хранит каталог тестов, вопросы и варианты ответов, выданные группам сессии, попытки студентов и результаты в отдельной PostgreSQL базе. Создание и выдача тестов требуют permission `USER_PERMISSION_TEST_MANAGE`; студент получает сессии и начинает попытку только для своей действующей группы MDM. Сервис сам проверяет дедлайн, подсчитывает правильные ответы и возвращает студенту варианты без признака правильности.
- MDM разрешает пользователю читать только собственный профиль; список пользователей и изменения доступны админу. Auth использует отдельный внутренний токен для чтения профиля перед выдачей JWT.
- Analytics хранит анкеты и ответы в отдельной базе; поддерживает пять типов опросов и ограничение повторных ответов по IP через `ANALYTICS_REEVALUATION`. В LK список, сводка и ответы отображаются на `/analytics`; публичный просмотр анкеты по ID не раскрывает существующие ответы.
- Dormitory получает MDM ID из проверенного Gateway-заголовка. Пользователь может создавать и читать свои записи; администрация управляет переносом и ручным созданием по permission `USER_PERMISSION_DORMITORY_MANAGE`. Календарь возвращает только занятые этажи, комнаты и даты.
- File формирует справки по данным профиля MDM, хранит файлы и заявки в отдельной базе. Студент подаёт заявку с видом документа и количеством экземпляров; деканат управляет статусами и формирует документы. Маршрут `/api/file/*` защищён Gateway.
- Базы `dev.core` разделены по сервисам и имеют суффикс `_prod`: `dvgmu_tickets_db_prod`, `dvgmu_test_db_prod`, `dvgmu_mdm_db_prod`, `dvgmu_auth_db_prod`, `dvgmu_dormitory_db_prod`, `dvgmu_analytics_db_prod`, `dvgmu_file_db_prod`, а также отдельные базы Control, Purchase, Facilities, Schedula и Tasks. Auth работает в контейнере `dvgmu_auth_prod` с volume `dvgmu_auth_prod_pgdata`; старые Auth-контейнер и данные не подключаются. В production Compose только Gateway публикуется во внешнюю сеть Traefik; остальные сервисы доступны через отдельную внутреннюю сеть.

Для `dev.core` в `.env` задайте `APP_DOMAIN=dev.core.fesmu.ru`, уникальные пароли баз, `FACILITIES_DB_PASSWORD`, `SCHEDULA_DB_PASSWORD`, `TASKS_POSTGRES_PASSWORD`, `GATEWAY_SHARED_SECRET`, `INTERNAL_SERVICE_TOKEN`, `JWT_SECRET` и токены сервисов. Оставьте `AUTH_COOKIE_SECURE=true`. `make prod-up` использует Compose-проект `dvgmu-prod`, поэтому не управляет запущенным проектом `api-gateway`.


Убедитесь, что DNS `dev.core.fesmu.ru` указывает на сервер Traefik, доступны его entrypoint `websecure` и certificate resolver `letsencrypt`, а внешняя сеть `traefik-network` уже создана. Make создаёт изолированную сеть `dvgmu-prod-backend`; Gateway подключён к обеим сетям, Auth, MDM и Tickets доступны только внутри backend-сети, а LK — через Traefik.

Traefik маршрутизирует `https://dev.core.fesmu.ru/api/*` в отдельный API Gateway; запросы к корню и остальным путям получает отдельный LK. `make prod-up` использует `.env`, изолированный Compose-проект `dvgmu-prod` и сеть `dvgmu-prod-backend`. У Auth и каждого сервиса собственная БД и volume с маркером окружения `prod`.

Plane запускается отдельно от сервисов портала. Описание локального запуска и Traefik-варианта на `mentor.fesmu.ru` находится в `apps/panel/README.md`.

В локальной разработке LK использует Gateway на `localhost:4052`; production-контейнер собирается из pnpm workspace через `apps/lk/Dockerfile`, затем Nginx отдаёт SPA через Traefik. Для полного запуска на сервере используйте `make prod-up`; для одной LK при работающем backend — `make lk-prod-up`.
