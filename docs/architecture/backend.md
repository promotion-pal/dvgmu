# Backend и API-контракты

## Границы сервисов

### API Gateway

Пакет `services/api-gateway` — HTTP reverse proxy. Он принимает публичные маршруты `/api/auth/`, `/api/mdm/` и `/api/tickets/`, отвечает на `/healthz`, проверяет allowlist Origin и обрабатывает preflight. Перед проксированием удаляет внешний API-префикс. Для трёх публичных Auth-маршрутов (token, session, logout) допускается запрос без уже действующего JWT; для защищённых запросов проверяется cookie.

Gateway валидирует подпись JWT, issuer и срок действия. Входящие `X-Authenticated-User-ID`, `X-Authenticated-User-UUID`, роли, permissions и `X-Gateway-Secret` удаляются и формируются заново. Удаляется `Authorization`, а Cookie не проксируется в MDM/Tickets. В Auth cookie остаётся доступной для session/logout.

### Auth

`services/auth` предоставляет HTTP JSON endpoints и хранит auth identity отдельно от MDM. Текущий provider — `auth-test-db`; пароли сравниваются с bcrypt hash в `auth_identities`, которая связывает уникальные `mdm_user_id` и `subject`. Email и имя пользователя берутся из MDM, а не из Auth DB.

При login Auth использует внутренний Connect RPC клиент к MDM (`UserFetchByEmail` и `UserFetchByID`) с `X-Internal-Service-Token`, проверяет активность профиля и выпускает 15-минутный JWT. Session endpoint повторно проверяет cookie и актуальность UUID/статуса по MDM, затем обновляет cookie. Интерфейсы provider и mapper создают точку замены для иного identity provider, однако OIDC/AD FS provider и синхронизация AD в коде не реализованы.

### MDM

MDM владеет профилями и доступом: `users`, `user_roles`, `user_permissions`. Сервис предоставляет `UserService` через Connect RPC: получение списка, по ID и email, создание, обновление и назначение ролей. Модель нормализует имя и email, валидирует обязательные имя/фамилию и формат email, поддерживает активный/неактивный статус.

`User.ToProto()` отдаёт роли и эффективные permissions. Роль Admin получает все объявленные permissions enum; другим пользователям возвращаются записи таблицы permissions. Это эффективные правила текущего кода, поэтому новые permission enum автоматически расширят полномочия Admin.

Авторизация контроллера различает доверенную Gateway identity и внутренний Auth token. Обычный `UserFetchByID` допускает собственный ID или Admin; список, создание, обновление и назначение ролей требуют Admin. `UserFetchByEmail` требует отдельный внутренний токен и используется Auth. Валидация межсервисного секрета выполняется constant-time сравнением.

### Tickets

Tickets владеет задачами. `TaskService.Create` проверяет `USER_TASK_CREATE`, очищает заголовок, создаёт запись с owner ID. `Fetch` требует `USER_TASK_READ`, а storage фильтрует запрос по `user_id` и сортирует по убыванию ID.

Контроллер извлекает пользователя из `X-Authenticated-User-ID`, но только если `X-Gateway-Secret` корректен. Каждый бизнес-запрос вызывает MDM `UserFetchByID` через `access.MDM`, передавая ID и секрет Gateway, и проверяет требуемое permission. ID пользователя в protobuf request удалён (номера полей зарезервированы), чтобы браузер не мог задавать владельца.

## Слои и обработка запроса

Типичный поток MDM/Tickets:

```text
HTTP/Connect handler → controller → service → repository/storage → GORM → PostgreSQL
                              ↘ protobuf/domain mapping ↗
```

Контроллер — граница транспорта: извлекает доверенную identity, преобразует сообщения, маппит доменные ошибки в Connect status. Сервис применяет сценарии и бизнес-правила. Storage использует GORM с context. Миграции Goose встроены в бинарь и выполняются при старте приложения. Отдельно Atlas используется командами разработки для генерации/проверки миграций на основе GORM схем.

Auth сочетает HTTP handlers с портами `IdentityProvider`, `IdentityMapper`, `UserClient`. Его bootstrap открывает Postgres, запускает Goose миграции и связывает provider, mapper, MDM client и HTTP сервер. Gateway не имеет доменной БД.

## Protobuf и RPC

Контракты находятся рядом с сервисами, которые ими владеют:

- `services/mdm/contract/mdm/**` описывает сущность User, перечисления ролей/permissions/status и `UserService`.
- `services/tickets/contract/tickets/**` описывает Task и `TaskService`.
- `packages/go` и `packages/ts` содержат сгенерированные клиенты/типы.

Connect RPC на MDM и Tickets оборачивается HTTP/2 cleartext сервером (`h2c`) и поддерживает gRPC-Web через Connect transport. Вызов Auth→MDM и Tickets→MDM также использует сгенерированный Connect HTTP client. Изменение wire-контракта должно сохранять protobuf field numbers и совместимость клиентов; удалённые поля нужно `reserved`, как сделано для `user_id`.

## Основные API операции

| Владелец | Операция | Доступ / назначение |
| --- | --- | --- |
| Auth | `POST /v1/auth/token` | Публичный в Gateway; принимает email/password; ставит сессионную cookie |
| Auth | `GET /v1/auth/session` | В Gateway доступен без JWT, но Auth требует cookie; продлевает сессию |
| Auth | `POST /v1/auth/logout` | Очищает cookie |
| MDM | `UserFetchByID` | Собственный профиль, Admin либо доверенный внутренний Auth read |
| MDM | `UserFetchByEmail` | Только внутренний Auth token |
| MDM | `UserFetch`, `UserCreate`, `UserUpdate`, `UserRolesSet` | Роль Admin из JWT claims |
| Tickets | `ListTasks` | Trusted Gateway ID + permission `USER_TASK_READ`; только собственные задачи |
| Tickets | `CreateTask` | Trusted Gateway ID + permission `USER_TASK_CREATE`; только title из тела |

## Модель доверия

Система использует два секрета межкомпонентного доверия:

- `JWT_SECRET` общий для Auth (подписывает) и Gateway (проверяет), минимум 32 байта.
- `GATEWAY_SHARED_SECRET` общий для Gateway, MDM и Tickets; MDM/Tickets принимают identity headers только при совпадении секрета.
- `INTERNAL_SERVICE_TOKEN` общий для Auth и MDM и разрешает Auth внутреннее чтение email/профиля.

В production Compose только Gateway подключён к Traefik сети и backend сети. Auth, MDM и Tickets соединены backend-сетью; база Auth дополнительно в отдельной internal-сети. Это ограничение сетевой поверхности дополняет прикладные проверки.

## Ошибки и доступность

Tickets при проверке разрешений синхронно зависит от MDM. Ошибка RPC MDM в текущем `taskError` не классифицируется как permission denial и превращается в Internal. Значит, отказ MDM блокирует список и создание задач. Межсервисного retry/circuit breaker в изученном коде не обнаружено.

Коды Connect формируются контроллерами для NotFound, AlreadyExists, InvalidArgument, Unauthenticated и PermissionDenied. Ошибка инфраструктуры обычно становится Internal. Gateway при ошибке cookie отвечает HTTP 401; CORS-origin вне allowlist — HTTP 403.
