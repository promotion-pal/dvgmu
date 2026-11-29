# Auth service

Auth содержит отдельную таблицу `auth_identities`. В ней хранятся связь с внутренним числовым `user_id` MDM, subject UUID и bcrypt-хэш пароля. Профиль, роли и permissions Auth получает из MDM и не копирует в свою базу. Во всех БД сервисов `user_id` означает MDM `User.id`; UUID предназначен для внешнего отображения пользователя и JWT `sub`.

Провайдер `auth-test-db` проверяет email и пароль в базе Auth, передает общий `ExternalIdentity` в Auth, а `IdentityMapper` связывает его с MDM-пользователем. Старое значение `AUTH_PROVIDER=test-db` временно поддерживается для совместимости. После проверки Auth загружает пользователя из MDM и выпускает JWT на 15 минут: `uid` содержит внутренний MDM ID, `sub` — UUID пользователя. JWT устанавливается как cookie `dvgmu_access_token` с `HttpOnly`, `SameSite=Lax` и `Path=/`; `Secure` выключен только в локальном dev и включён в production. Auth возвращает внутренний `user_id` фронтенду только для загрузки профиля; в интерфейсе пользователь видит UUID.

HTTP-маршруты регистрирует выбранный `IdentityProvider`. Поэтому будущий адаптер AD FS сможет использовать OIDC Authorization Code и callback, передать проверенную внешнюю identity в тот же процесс сопоставления с MDM и выдачи JWT. Провайдер и `IdentityMapper` заменяются независимо от хранилища профилей, JWT и Gateway.

Для начальной настройки запусти `make set-admin`, чтобы создать профиль администратора в MDM, затем `make set-login`, чтобы задать пароль по внутреннему MDM ID. `set-login` получает email из профиля MDM, проверяет, что пользователь активен, и сохраняет email с bcrypt-хэшем пароля в Auth. Для входа фронтенд отправляет `POST /api/auth/v1/auth/token` с email из MDM и паролем; браузер использует credentials. `GET /api/auth/v1/auth/session` проверяет и продлевает действующую сессию, `POST /api/auth/v1/auth/logout` очищает cookie.

Подключение к MDM и адреса upstream Gateway вынесены в `.env.example`. У контейнеров переменные БД унифицированы как `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSLMODE`, а настройки хоста имеют префиксы сервиса: `TICKETS_DB_*`, `MDM_DB_*`, `AUTH_DB_*`.
