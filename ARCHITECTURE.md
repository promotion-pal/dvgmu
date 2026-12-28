# Архитектура портала ДВГМУ

Как устроены сервисы, как они связаны и откуда берутся общие схемы.

## 1. Карта

```
                       ┌──────────────┐
  браузер ────────────▶│ fesmu web    │  apps/fesmu/web (React)
     │                 └──────┬───────┘
     │ вход, /me, refresh     │ Connect RPC + cookie fesmu_at
     ▼                        ▼
┌─────────┐  JWKS     ┌──────────────┐  прокси / клиенты
│  auth   │◀──────────│  fesmu api   │──────────────┬──────────┬───────────┐
└──┬───┬──┘           └──────────────┘              │          │           │
   │   │ objectGUID → человек                       ▼          ▼           ▼
   │   └───────────────────────────────────────▶ ┌─────┐  ┌─────────┐ ┌─────────┐
   │                                             │ mdm │  │analytics│ │ tickets │
   │ пароль (WS-Trust)                           └─────┘  └─────────┘ └─────────┘
   ▼                                                ▲          ▲
┌─────────┐   Yandex 360 (SAML) ──▶ auth            │          │ анкета по QR
│  AD FS  │                         sync ───────────┘     fesmu api → file
└─────────┘                         (MDM ↔ AD, только чтение)
```

## 2. Сервисы

| Сервис | Папка | Что делает | Своя БД | Кто вызывает |
|---|---|---|---|---|
| **fesmu web** | `apps/fesmu/web` | Интерфейс портала | — | браузер |
| **fesmu api** | `apps/fesmu/api` | Логика портала: расписание, закупки, тесты, экзаменационное тестирование, справки, опросы, права. Шлюз к сервисам. | 5 баз: purchase, infrastructure, tests, exam tests, library | fesmu web |
| **auth** | `services/auth` | Вход через AD (AD FS), токены fesmu, SAML IdP для Yandex 360, активация и смена пароля в AD | identities, refresh_tokens | браузер, fesmu api, Yandex 360 |
| **mdm** | `services/mdm` | Главный справочник людей: пользователи, студенты, сотрудники, роли, доступы, подразделения, связка с AD (`ad_object_id`) | да | auth, fesmu api, schedula, sync |
| **analytics** | `services/analytics` | Опросы по QR и их ответы | да | fesmu api |
| **tickets** | `services/tickets` | Заявки (общежитие, здания) | да | fesmu api |
| **tasks** | `services/tasks` | Каталог услуг, формы и регистрация заявок | да | fesmu api |
| **file** | `services/file` | Генерация документов (справки), разбор Excel | да | fesmu api |
| **notification** | `services/notification` | [Уведомления кабинета](docs/PORTAL_NOTIFICATIONS.md) с подписками на почту и MAX, отдельный режим SMTP | PostgreSQL | fesmu api, tasks, schedula |
| **facilities** | [`services/facilities`](services/facilities/README.md) | Помещения, корпуса, клинические базы, закрепление за кафедрами и закрытия | PostgreSQL | fesmu api, schedula |
| **schedula** | [`services/schedula`](services/schedula/README.md) | Учебная нагрузка, назначения, проверки конфликтов и публикация датированных занятий | PostgreSQL | fesmu api |
| **sync** | `services/sync` | Сверка MDM ↔ AD: читает обе стороны и пишет расхождения в лог | — | запускается по таймеру |

Продовый `apps/fesmu/docker-compose.yml` содержит API, веб и все шесть БД
с прежними каталогами `api/db/*`; API ждёт готовности своих БД и применяет
миграции автоматически. `apps/fesmu/docker-compose.dev.yml` запускает
изолированный локальный стек из `dev/docker-compose.yml` (проект `fesmu_local`).
Права экзаменационного банка и сессий — отдельные `exam_tests.fetch/post`;
обычные `tests.fetch/post` доступа к экзаменам не дают.
Публичная страница `/exam-testing` — единая точка входа для компьютерного класса:
номер зачётки, выбор назначенного экзамена и прохождение остаются на одном адресе.
Анонимный `ExamPublicFetch` разрешает номер зачётки через фильтр MDM в UUID и
отдаёт только назначенные этому UUID открытые экзамены. `exam_assignments`
в экзаменационной БД связывает сессию с UUID MDM; старт повторно проверяет связь.
ФИО/группа и UUID результата берутся из MDM. В MDM добавлен `UserDirectoryService`
и `GET /users` с фильтрами роли/курса/группы/подразделения и пагинацией;
шлюз FESMU оставляет общий справочник ADMIN, а преподавателям предоставляет
студенческий `ExamAudienceFetch` с правом `exam_tests.post`.
Подробности: [назначения экзаменов](docs/EXAM_ASSIGNMENTS.md).

### Campus в API портала

[Модуль Campus](apps/fesmu/api/internal/modules/campus) использует базу `infrastructure` для дежурств и заселения, журнала занятий, банков тестов, попыток, документов и материалов клиники. У прежних тестов и ExamV2 остаются собственные базы и ссылки. При переходе с [прежней формы общежития №2](dev/campus-dormitory/README.md) запись в Campus открывается после сверки и блокировки старого ввода.

[Схемы](apps/fesmu/api/contract/fesmu/campus) принадлежат FESMU. Сетевые имена сервисов сохраняют префикс `contract.campus`. Публичное чтение материалов клиники ограничено опубликованными записями. Методы студенческих сессий, включая `PublicStudentSessionsList`, требуют входа и проверки владельца зачётки. Для проверки прав и входа есть [изолированный стенд Campus](dev/campus-stand/README.md).

MDM возвращает зачисления через `StudentFetch`. Без параметров сохраняется общая выборка, параметры `user_id` и `record_book` вместе сужают её до совпадения обоих полей. Код программы сохраняется при назначении тестов. Для ведомостей и справок программы 11 и 40 относятся к факультету фармации и биомедицины, 55–57 и 71 к медико-гуманитарному, 60, 62 и 64 к колледжу. Вход в раздел требует отдельного права. Подразделения колледжа 54 и 140 ограничивают выборку его программами.

**Сайты при сервисах** (Next.js, в общем pnpm workspace, TS схем — из `@fesmu/contract`):
- `services/dormitory` — общежитие (сайт и api, пакеты `contract.dormitory.*`);
- `services/mentor` — наставничество (сайт и api, пакеты `contract.mentor.*`).

**Отдельно:** `services/ojs` — журналы (Open Journal Systems, PHP, без схем).

**Статические сайты:** `apps/ksm`, `apps/guide`, `apps/unistom`, `apps/profile`, `apps/course`.

**Панель задач:** `panel/plane-app` — Plane Community со своими PostgreSQL, Redis, RabbitMQ и MinIO. Запуск: `make panel-up` или общий `make up`. Настройки GitHub: `panel/README.md`.

## 3. Как сервисы связаны

Сервисы общаются только по сети, через **Connect RPC** (HTTP, JSON или protobuf). Общих баз нет.

| Откуда | Куда | Как | Зачем |
|---|---|---|---|
| fesmu api | notification | `InboxService` через `PACKAGE_NOTIFICATION` | личная история, отметки и настройки каналов по UUID из сессии |
| notification | SMTP, MAX | SMTP с TLS, HTTPS и входящий `POST /hooks/max` | коды подтверждения и сообщения по выбранным категориям, оба канала выключены по умолчанию |
| fesmu api, tasks, schedula | notification | внутренний `InboxPublisherService`, токен каждого источника | доставка из локальных очередей с защитой от дублей |
| fesmu web | fesmu api | Connect RPC, cookie `fesmu_at` | все данные портала |
| fesmu web | auth | `/login`, `/api/v1/auth/me`, `/refresh` | вход и сессия |
| fesmu api | auth | `/.well-known/jwks.json` | проверка подписи `fesmu_at` |
| fesmu api | auth | прокси `contract.auth.v2.IdentityService` (служебный токен) | страница «Авторизация» в админке |
| fesmu api | mdm | прокси `contract.service.UserService` | люди, роли, доступы (только ADMIN) |
| fesmu api | analytics | прокси (только чтение) + модуль `survey` (запись) | опросы и отчёты |
| fesmu api | tickets | прокси (право раздела «Заявки») | заявки общежитий и зданий |
| fesmu api | tasks | прокси `CreateTask`, `ListMyTasks`, `GetMyTask`, `GetMyTaskHistory` через `PACKAGE_REQUESTS` | регистрация, список, карточка и история заявок автора |
| fesmu api | tasks | прокси `QueueAccessService` через `PACKAGE_REQUESTS` | администратор управляет правом просмотра очереди по UUID пользователя |
| fesmu api | tasks | прокси `DirectionAccessService` через `PACKAGE_REQUESTS` | администратор настраивает, кто назначает и кто исполняет заявки по направлению |
| fesmu api | tasks | прокси `ListEligibleAssignees`, `AssignTask` через `PACKAGE_REQUESTS` | выбор исполнителя и назначение по праву в направлении заявки |
| fesmu api | tasks | прокси `ListTransferTargets`, `TransferTask` через `PACKAGE_REQUESTS` | диспетчер передаёт открытую заявку между очередями с указанием причины |
| fesmu api | tasks | прокси `ListAssignedTasks`, `GetAssignedTask` через `PACKAGE_REQUESTS` | список и карточка заявок, назначенных текущему исполнителю |
| fesmu api | tasks | прокси `GetStartTaskTransition`, `UpdateStartTaskTransition`, `StartTask` через `PACKAGE_REQUESTS` | администратор настраивает переход услуги, исполнитель применяет его к назначенной заявке |
| fesmu api | tasks | прокси `GetCompleteTaskTransition`, `UpdateCompleteTaskTransition`, `CompleteTask` через `PACKAGE_REQUESTS` | администратор настраивает завершение услуги, исполнитель сохраняет результат и конечный статус |
| fesmu api | tasks | прокси `ListMyQueues`, `ListQueueTasks`, `GetQueueTask` через `PACKAGE_REQUESTS` | доступные пользователю очереди, список и карточка заявки по персональному праву просмотра |
| fesmu api | tasks | прокси `CreateDirection`, `UpdateDirection`, `RecoverReviewTask` через `PACKAGE_REQUESTS` | администратор выбирает резервную очередь отдельно для каждого направления. Передача старой заявки требует прав распределения в её направлении и просмотра очереди |
| tasks | auth | `/.well-known/jwks.json` | проверка сессии FESMU через общий пакет `packages/authsession` |
| tasks | mdm | `UserFetchByUUID` | проверка профиля и подразделения заявителя, роли администратора и активного профиля получателя права |
| fesmu api | schedula | Connect RPC со служебным токеном и UUID подтверждённой сессии для закрытых RPC | Личное расписание, планирование и публичный архив |
| fesmu api | facilities | `RoomService` | Управление фондом, отчёт по выбранным помещениям и проверка привязки инвентаря к помещениям |
| schedula | facilities | `RoomService` | Перенос прежнего фонда, обновление локальных данных для размещения и запись через совместимые RPC расписания |
| schedula | mdm | `UserService`, `UserDirectoryService` | Эффективные права, группы и численность студентов, справочник преподавателей |
| fesmu api | file | клиент `FilesService` | справки |
| auth | AD FS | WS-Trust | проверка пароля → objectGUID |
| auth | mdm | `UserFetchByADObjectID` (служебный токен) | человек и роли по objectGUID |
| sync | mdm, AD (LDAP) | чтение | поиск расхождений |
| Yandex 360 | auth | SAML | вход в почту по учётке AD |
| GitHub Actions | Plane | REST API v1, API token | статусы задач по PR и явным маркерам коммитов |

## 4. Вход пользователя

1. Портал проверяет сессию: `GET auth/api/v1/auth/me`. Сессии нет → экран «Войти».
2. «Войти» → `auth/login?return=<портал>`.
3. auth отправляет логин и пароль в **AD FS** (WS-Trust). AD FS отвечает утверждением с objectGUID учётки.
4. auth ищет человека в **MDM** по objectGUID (`users.ad_object_id`).
   - Нашёл и активен → auth ставит cookie `fesmu_at` (JWT, 15 мин) и `fesmu_rt` (refresh, 30 дней) и возвращает пользователя в портал.
   - Не нашёл → вход есть, но `/me` отвечает `not_linked`.
5. fesmu api проверяет `fesmu_at` по ключу из JWKS auth и пускает по ролям и правам из токена.

При вызове `CreateTask` портал передаёт сессию в `tasks`. Сервис проверяет токен, берёт UUID автора из него и проверяет активность профиля в MDM. Если MDM вернул одно подразделение, оно сохраняется в заявке. Очередь определяется общим маршрутом услуги.

Локальный `make dev-up` подключает `tasks` к Auth, MDM и Facilities. Для отдельного запуска сервиса задайте `TASKS_AUTH_JWKS_URL` и `TASKS_MDM_URL` для авторизации, а также `TASKS_FACILITIES_URL` и `TASKS_FACILITIES_READ_TOKEN` для чтения справочника помещений. Адреса должны быть доступны из контейнера `tasks`.

## 5. Общие схемы (контракты)

Схема — файл `.proto`. Он описывает сообщения, enum и методы сервиса.

**Где лежат.** Схема лежит у владельца, в папке с его именем:
```
services/mdm/api/contract/mdm/{entity,enum,service}/…
services/analytics/api/contract/analytics/…
services/facilities/api/contract/facilities/…
services/schedula/api/contract/schedula/…
apps/fesmu/api/contract/fesmu/{entity,enum,service}/vN/…
services/auth/api/contract/auth/{v1,v2}/…
```

**Как связаны.** Корневой `buf.yaml` объединяет все схемы в один workspace. Поэтому одна схема подключает другую по пути с именем владельца:
```proto
import "mdm/entity/user.entity.proto";   // в схеме file — тип User из mdm
```

**Генерация.** `make proto` (= `buf generate` по `buf.gen.yaml`):

| Что | Куда | Как подключают |
|---|---|---|
| Go | `packages/go` — модуль `fesmu/contract` | `import "fesmu/contract/mdm/entity"`; в `go.mod`: `replace fesmu/contract => ../../../packages/go` |
| TypeScript | `packages/ts` — пакет `@fesmu/contract` | `import … from "@fesmu/contract/mdm/entity/user.entity_pb"` |

`make proto-check` (его же запускает CI) — сгенерированный код совпадает со схемами.

**Правило совместимости.** Сервисы выкатываются в разное время.
- Можно: добавить поле с новым номером, добавить метод, добавить значение enum.
- Нельзя: удалить или перенумеровать поле, сменить тип, переименовать пакет или сервис. Для этого нужна новая версия API (пример — `auth/v1` и `auth/v2`).

**Имена пакетов.** У каждого владельца свой proto-пакет (`contract.analytics.*`, `contract.dormitory.*`, `contract.mentor.*`); общий `contract.entity` — только у mdm. Иначе в одном workspace имена конфликтуют.

## 6. Сборка и выкатка

- Каждый бэкенд — свой Docker-образ. Контекст сборки — корень репозитория. `Dockerfile.dockerignore` пускает в контекст только `packages/go` и папку api этого сервиса.
- В образ попадает только бинарник. Схемы, `.proto` и `packages/` в нём не нужны.
- Изменили схему → `make proto` → пересобрать сервисы, которые её используют.
- Стенд: `./stand.sh <сервис|fesmu> up -d --build` (нужен `STAND=…` в `.env`).

## 7. Локальный запуск всего портала

```bash
make dev-up      # весь портал в Docker (dev/docker-compose.yml)
make dev-seed    # тестовые люди в MDM
# веб http://localhost:18300 · fesmu api :18200 · auth :18201 · mdm :18205
make dev-down
```

Для сквозных проверок используйте `make test-seed` и [список тестовых учёток](dev/test-seed/README.md).
Команда пересоздаёт только тома проекта `fesmu_test_seed`, поднимает портал на
http://127.0.0.1:28300 и подключает Salaria к общим Auth и MDM. Остановка через `make test-seed-down`.
Основной проект `fesmu_local` и его данные сохраняются.

В проде Salaria остаётся выключенной до подключения штатного источника расчётных листков.
Целевая схема использует общую авторизацию портала, отдельную БД Salaria, раздельные
права загрузчика и API и аудит доступа. Локальный обмен, тестовые роли, ADFS Mock и
демонстрационные данные не входят в продовую конфигурацию.

**Новый сервис заявок `tasks`.** После входа в локальный портал откройте `/lk/tasks`
через «Сервис заявок» → «Заявки». Фронтенд отправляет ConnectRPC с сессией в API портала
(`VITE_API_URL`, локально `http://localhost:18200`). Шлюз направляет запросы
`/tasks.service.*` в `PACKAGE_REQUESTS` (`http://tasks:4052` в Compose).
Сервис хранит данные в отдельной локальной базе. На пустой базе каталог
показывает «Услуги не найдены». Раздел `/lk/tickets` использует прежний сервис `tickets`.

Для работы над вебом с горячей перезагрузкой из корня репозитория запустите API без контейнера `web`:

```bash
docker compose -f dev/docker-compose.yml stop web
docker compose -f dev/docker-compose.yml up -d --build api tasks
make dev-seed
VITE_API_URL=http://localhost:18200 VITE_AUTH_URL=http://localhost:18201 \
  pnpm --dir apps/fesmu/web dev --port 18300 --strictPort
```

`TASKS_GRPC_PORT` меняет порт прямого доступа к `tasks` с хоста. Порт внутри сети Compose остаётся 4052.
Прокси Vite `/tasks-api` удаляет cookie и заголовок Authorization, поэтому для проверки сессии используйте шлюз портала.
Если запущен отдельный стек `make tasks-dev`, остановите его через `make tasks-dev-stop`
или назначьте одному из стеков другой порт.

**Данные.** Локальные базы новые и пустые: боевые опросы, заявки и люди лежат в базах на сервере. Чтобы работать с реальными данными, загрузите копию базы:

```bash
# на сервере — копия базы сервиса (пример: analytics)
docker exec dvgmu_apps_analytic_db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > analytics.dump
# локально — загрузить в портал (заменяет локальные данные этой базы)
make dev-import DB=analytics FILE=~/Downloads/analytics.dump
```

В копиях mdm и analytics есть персональные данные. Храните файлы копий только у себя и удаляйте после загрузки.

**AD локально недоступен** — вместо AD FS работает `dev/adfs-mock`:
- тот же протокол WS-Trust, что у AD FS, поэтому код auth не меняется;
- пользователи — в `dev/adfs-mock/users.json`;
- подпись ответа не проверяется: локально `AUTH_ADFS_SIGNING_CERT_PEM` не задан. На проде он задан, и подделать ответ нельзя.

| Логин | Пароль | В MDM | Что проверяет |
|---|---|---|---|
| `admin` | `admin123` | ADMIN | вся админка |
| `staff` | `staff123` | STAFF | ограничения прав |
| `nolink` | `nolink123` | нет | ответ `not_linked` |

Не работает локально (нужен настоящий AD): запись пароля в AD (`/activate`, `/password` — режим заглушки), SAML для Yandex 360, сверка sync.
