# API Gateway

Локальный единый вход для API: `http://localhost:4052`.

- `POST /api/auth/v1/auth/token` — Auth service.
- `/api/mdm/*` — MDM; префикс `/api/mdm` удаляется перед пересылкой.
- `/api/tickets/*` — Tickets; префикс `/api/tickets` удаляется перед пересылкой.
- `/api/dormitory/*` — Dormitory; префикс `/api/dormitory` удаляется перед пересылкой.
- `/api/file/*` — File; префикс `/api/file` удаляется перед пересылкой.
- `/api/auth/*` — Auth; префикс `/api/auth` удаляется перед пересылкой.
- `/api/schedula/*` — Schedula; Gateway проверяет cookie и передаёт сервису проверенную identity и внутренний сервисный токен.
- `/api/tasks/*` — Tasks; префикс `/api/tasks` удаляется перед пересылкой. Gateway проверяет cookie и передаёт сервису проверенную identity.
- `GET /healthz` — проверка доступности Gateway.

`POST /api/auth/v1/auth/token`, `GET /api/auth/v1/auth/session` и `POST /api/auth/v1/auth/logout` — публичные маршруты Gateway; Auth проверяет учётные данные или cookie сессии. Все остальные маршруты требуют cookie `dvgmu_access_token`. Gateway проверяет подпись, issuer и срок JWT, удаляет переданные клиентом identity-заголовки и сам передаёт сервисам `X-Authenticated-User-ID`, `X-Authenticated-User-UUID`, `X-Authenticated-Roles`, `X-Authenticated-Permissions` и внутренний `X-Gateway-Secret`. Вызовы MDM и Tickets получают проверенную identity, но Gateway не пересылает им JWT cookie.

Фронтенд использует только Gateway и отправляет cookie с `credentials: include`. CORS включает credentials и принимает только origins из allowlist. В локальном dev Compose порты сервисов опубликованы на localhost для связи раздельных Compose-проектов. В production Compose у Auth, MDM, Tickets и Dormitory нет опубликованных портов; внешний API публикует Gateway через Traefik.
