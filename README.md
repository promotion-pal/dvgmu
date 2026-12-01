# DVGМУ

Монорепозиторий включает личный кабинет (`apps/lk`), API Gateway, Auth, MDM, Tickets, Analytics, Dormitory и File; сервисы написаны на Go, контракты хранятся в protobuf.

## Требования

- Docker Compose
- Node.js и pnpm (версия из `package.json`)
- Go
- Buf CLI для генерации protobuf
- Atlas CLI для команд миграций

## Первичная настройка

```sh
cp .env.example .env
pnpm install
```

`.env` используется Docker Compose. Локальный файл не добавляется в Git.

## Основные команды Make

| Команда | Действие |
| --- | --- |
| `make dev` | Собирает и запускает Postgres, Tickets, Analytics, MDM, Dormitory, Auth и API Gateway в Docker, затем запускает Vite. Фронтенд доступен на `http://localhost:5173`, Gateway — `4052`, Auth — `4053`, API задач — `4050`, MDM — `4051`, Dormitory — `4054`, Analytics — `4056`. |
| `make dev-stop` | Останавливает локальные контейнеры. Данные Postgres сохраняются в Docker volumes. |
| `make prod-up` | Собирает и запускает MDM, Tickets, Analytics, Dormitory, Auth, Gateway и LK через production Compose. Traefik делит `api.mentor.fesmu.ru`: `/api/*` идёт в Gateway, остальные маршруты — в LK. |
| `make prod-down` | Останавливает production сервисы без удаления данных Postgres. |
| `make lk-prod-up` / `make lk-prod-down` | Отдельно запускает или останавливает LK за Traefik, если backend уже поднят. |
| `make set-admin` | Интерактивно создаёт администратора в новой production-базе MDM; спрашивает имя, фамилию, необязательное отчество и email. Старую базу не использует. |
| `make set-login` | Задаёт пароль существующему активному MDM ID; email для входа берётся из MDM, пароль вводится скрыто и хранится только в виде bcrypt-хэша в Auth. |
| `make set-admin-dev` | Создаёт администратора в локальной dev-базе MDM. Запусти после `make dev`. |
| `make set-login-dev` | Задаёт пароль локальному активному MDM ID для входа через dev Auth. Запусти после `make set-admin-dev`. |
| `make panel-up` | Запускает Plane локально с публикацией портов 80/443; настройки и секреты — в `apps/panel/plane-app/plane.env`. |
| `make panel-prod-up` | Запускает Plane за существующим Traefik на `mentor.fesmu.ru`; требует `plane.env`, `plane.prod.env` и внешнюю Docker-сеть `traefik-network`. |
| `make panel-down` / `make panel-prod-down` | Останавливает локальный или Traefik-вариант Plane, сохраняя Docker volumes. |
| `make panel-ps` / `make panel-logs` | Показывает состояние контейнеров или следит за логами Plane. |
| `make proto` | Генерирует Go и TypeScript код из контрактов MDM, Tickets, Analytics и Dormitory в `packages/go` и `packages/ts`. |
| `make tickets-migrate-status` | Показывает состояние миграций Atlas. |
| `make tickets-migrate-diff` | Создаёт миграцию на основе Go-моделей. |
| `make tickets-migrate-lint` | Проверяет последние миграции. |
| `make mdm-migrate-status` | Показывает состояние миграций MDM. |
| `make mdm-migrate-diff` | Создаёт миграцию MDM на основе Go-моделей. |
| `make mdm-migrate-lint` | Проверяет последние миграции MDM. |
| `make dormitory-migrate-status` | Показывает состояние Goose-миграций Dormitory. |
| Analytics применяет Goose-миграции автоматически при запуске сервиса. |

Для локальной разработки сервис использует настройки `services/tickets/config/local.yaml`; значения подключения к Postgres можно менять через `.env`.

Полный перечень настраиваемых параметров сервисов находится в [`.env.example`](.env.example). `*_DB_HOST` задаёт Docker DNS-имя сервера PostgreSQL, а `*_DB_NAME` — логическое имя базы внутри сервера. `*_DB_PORT` — опубликованный порт базы для локальных подключений с хоста; `DB_INTERNAL_PORT` — порт внутри Docker-сети. `*_GRPC_PORT` задаёт dev-порт сервиса, `*_GRPC_INTERNAL_PORT` — production-порт. Адреса с суффиксом `_DEV` предназначены для локальной разработки; значения без него — для production-сети.

Переменные `POSTGRES_DB`, `POSTGRES_USER` и `POSTGRES_PASSWORD` инициализируют кластер только при первом запуске на пустом data volume. Изменение `.env` не переименовывает существующую SQL-базу и не меняет уже сохранённые в ней данные/учётные данные; для существующих volumes значения приложения должны соответствовать реально созданной базе.

Миграционные команды выполняются из `services/tickets` и требуют установленного Atlas CLI. Для проверки production Compose:

```sh
docker compose -f services/tickets/docker-compose.yml config
```

Auth сейчас использует провайдер `auth-test-db`: проверяет пароль по bcrypt-хэшу в таблице `auth_identities`, получает профиль, роли и permissions из MDM и выдаёт JWT. Позже этот адаптер можно заменить на OIDC-подключение к AD FS; данные профиля и роли остаются в MDM. Для начального доступа создай MDM-профиль командой `make set-admin`, затем привяжи пароль через `make set-login`. Настройки БД и upstream-адреса Gateway находятся в `.env.example`.

## Архитектура API

```text
Браузер → API Gateway → Auth / MDM / Tickets / Analytics / Dormitory / File
                          Auth → MDM
                    Tickets → MDM
                 Dormitory → MDM (проверка permission)
                      File → MDM (данные студента для справки)
```

- Браузер обращается к единому Gateway. При `VERSION=dev` используется `http://localhost:4052`, при `VERSION=prod` — текущий домен сайта; маршруты `/api/auth/*`, `/api/mdm/*`, `/api/tickets/*`, `/api/analytics/*`, `/api/dormitory/*` и `/api/file/*` направляются в соответствующие сервисы.
- Вход выполняет Auth. Email и профиль пользователя берутся из MDM; Auth хранит MDM ID, subject и bcrypt-хэш пароля, проверяет пароль и подписывает JWT.
- Gateway проверяет подпись, issuer и срок JWT. Он удаляет входящие identity-заголовки клиента и сам добавляет проверенные ID, роли, permissions и межсервисный секрет.
- Tickets получает ID из доверенного заголовка Gateway, проверяет `TASK_READ` или `TASK_CREATE` через MDM и сохраняет задачу с владельцем. ID пользователя в protobuf-запросе больше не передаётся.
- MDM разрешает пользователю читать только собственный профиль; список пользователей и изменения доступны админу. Auth использует отдельный внутренний токен для чтения профиля перед выдачей JWT.
- Analytics хранит анкеты и ответы в отдельной базе; поддерживает пять типов опросов и ограничение повторных ответов по IP через `ANALYTICS_REEVALUATION`. В LK список, сводка и ответы отображаются на `/analytics`; публичный просмотр анкеты по ID не раскрывает существующие ответы.
- Dormitory получает MDM ID из проверенного Gateway-заголовка. Пользователь может создавать и читать свои записи; администрация управляет переносом и ручным созданием по permission `USER_PERMISSION_DORMITORY_MANAGE`. Календарь возвращает только занятые этажи, комнаты и даты.
- File формирует справки по данным профиля MDM, хранит файлы и заявки в отдельной базе. Студент подаёт заявку с видом документа и количеством экземпляров; деканат управляет статусами и формирует документы. Маршрут `/api/file/*` защищён Gateway.
- Базы разделены по сервисам: `dvgmu_tickets_db`, `dvgmu_mdm_db`, `dvgmu_auth_db`, `dvgmu_dormitory_db`, `dvgmu_analytics_db` и `dvgmu_file_db`. В production Compose только Gateway публикуется во внешнюю сеть Traefik; Auth, MDM, Tickets, Analytics, Dormitory и File принимают соединения из внутренней сети сервисов.

Перед первым production-запуском задайте в серверном `.env` `FILE_DB_PASSWORD`, `GATEWAY_SHARED_SECRET`, `INTERNAL_SERVICE_TOKEN` и `JWT_SECRET`; установите `VERSION=prod`. Секреты должны быть уникальными и надёжными; не используйте примерные значения из `.env.example`.

Для production запуска используется `make prod-up`. Шесть PostgreSQL-баз сохраняются в постоянных Docker volumes с именами `dvgmu_*_pgdata`, поэтому смена ветки или расположения checkout сама по себе их не переключает. `make prod-up` запускает сервисы с этими volumes и не ищет и не переносит данные из старых контейнеров, bind-папок или legacy volumes. Перед запуском убедитесь, что нужные данные находятся именно в настроенных Compose volumes. Не используйте `docker compose down -v` и `docker volume rm dvgmu_*_pgdata`: эти команды удаляют сами базы; обычный `make prod-down` тома сохраняет.

Убедитесь, что DNS `api.mentor.fesmu.ru` указывает на сервер Traefik, доступны его entrypoint `websecure` и certificate resolver `letsencrypt`, а внешняя сеть `traefik-network` уже создана. Make создаёт сеть `dvgmu-backend`; Gateway подключён к обеим сетям, Auth, MDM и Tickets доступны только внутри backend-сети, а LK — через Traefik.

Traefik маршрутизирует `https://api.mentor.fesmu.ru/api/*` в API Gateway; запросы к корню и остальным путям хоста получает LK. Под `/api` находятся `/api/auth/*`, `/api/mdm/*`, `/api/tickets/*`, `/api/analytics/*`, `/api/dormitory/*` и `/api/file/*`. Gateway router имеет больший приоритет, чем SPA-router LK. Для production в корневом `.env` задайте `VERSION=prod`; LK использует текущий домен как базовый адрес API и добавляет `/api/...`. Для локальной разработки используйте `VERSION=dev`, тогда LK обращается к Gateway на `http://localhost:4052`. В `.env` задайте `APP_DOMAIN=api.mentor.fesmu.ru`; он используется и для LK, и для API router. Адрес MDM задаётся один раз переменными `MDM_URL` (production) и `MDM_URL_DEV` (dev), а Compose передаёт нужное значение всем сервисам-клиентам MDM. `DEV_ORIGINS` задаёт локальные CORS origins.

Plane запускается отдельно от сервисов портала. Описание локального запуска и Traefik-варианта на `mentor.fesmu.ru` находится в `apps/panel/README.md`.

В локальной разработке LK использует Gateway на `localhost:4052`; production-контейнер собирается из pnpm workspace через `apps/lk/Dockerfile`, затем Nginx отдаёт SPA через Traefik. Для полного запуска на сервере используйте `make prod-up`; для одной LK при работающем backend — `make lk-prod-up`.
