# Тестовый стенд fesmu рядом с продом

```
/home/rostik/work/fesmu       main         прод (core.fesmu.ru)
/home/rostik/work/fesmu-3.0   release/3.0  стенд (APP_DOMAIN / API_DOMAIN)
```

`docker-compose.yml` один на оба: без `STAND` в `.env` — прежние прод-имена
(`fesmu_core_app`, `fesmu_core_api`, core.fesmu.ru), с `STAND=3_0` — свои
контейнеры `fesmu_core_3_0_*`, роутеры и домены.

**На стенде всегда `./stand.sh …`, не голый `docker compose`** — без `STAND`
скрипт откажется работать.

Стенд ходит в mdm стенда (`PACKAGE_MDM=http://dvgmu_apps_3_0_mdm_api:4000`),
а базы закупок/инфраструктуры — общие с продом. api при старте применяет свои
миграции, поэтому стенд можно поднимать, только пока в release/3.0 нет новых
миграций относительно того, что уже применено в проде. Появятся — стенду нужны
копии баз, как у mdm (dvgmu_apps/docs/stand.md).

## .env стенда

Скопировать `.env` прода и дописать:

```
STAND=3_0
APP_DOMAIN=core3.fesmu.ru
API_DOMAIN=api.core3.fesmu.ru
AUTH_DOMAIN=auth3.fesmu.ru
VITE_API_URL=https://api.core3.fesmu.ru
VITE_AUTH_URL=https://auth3.fesmu.ru
PACKAGE_MDM=http://dvgmu_apps_3_0_mdm_api:4000
ALLOWED_ORIGINS=https://core3.fesmu.ru
```

(`PACKAGE_MDM`/`ALLOWED_ORIGINS` уже есть в `.env` — последнее значение в
файле перекрывает прежнее.)

Домены задаются в обоих Compose-каталогах: в `apps/fesmu/.env` —
`APP_DOMAIN`, `API_DOMAIN`, `AUTH_DOMAIN`; в `services/auth/.env` — те же
`APP_DOMAIN` и `AUTH_DOMAIN`. Для прода оставьте `core.fesmu.ru`,
`api.core.fesmu.ru`, `auth.fesmu.ru`; для стенда используйте адреса выше.
`VITE_API_URL` и `VITE_AUTH_URL` — необязательные полные URL-переопределения
(обычно должны соответствовать `API_DOMAIN` и `AUTH_DOMAIN`). Переменные
`AUTH_SAML_IDP_BASE_URL`, `AUTH_SAML_IDP_ENTITY_ID`, `AUTH_LOGIN_ALLOWED_RETURN_HOSTS`
и `AUTH_LOGIN_DEFAULT_RETURN_URL` можно оставить пустыми: Compose сформирует их
из доменов. `AUTH_ADFS_RELYING_PARTY_ID` по умолчанию строится из `AUTH_DOMAIN`, но должен
совпадать с Relying Party ID, зарегистрированным в AD FS. При смене AUTH-домена
проверьте также регистрацию SAML Entity ID/SSO URL в Yandex 360. Для стенда ограничьте cookie auth его доменом, например
`AUTH_COOKIE_DOMAIN=.core3.fesmu.ru` и
`AUTH_SAML_IDP_COOKIE_DOMAIN=.core3.fesmu.ru`, чтобы тестовая сессия не
пересекалась с production.

## Вход (3.0)

Пароля сайта (`VITE_ACCESS_PASSWORD`) больше нет: страницы приложения пускают
только после входа через auth (`VITE_AUTH_URL`, по умолчанию
https://auth.fesmu.ru), api проверяет access-токен из cookie `fesmu_at` по
публичному ключу auth. Публичные страницы (`/schedule`, `/vaccination`,
`/tests/take/…`) — без входа, как и раньше.

В `.env` стенда:

```
AUTH_SERVICE_URL=http://dvgmu_apps_3_0_auth_api:4000
VITE_AUTH_URL=https://auth.fesmu.ru
```

Пустой `AUTH_SERVICE_URL` — api без защиты. `AUTH_SESSION_COOKIE_NAME`, если остался из прода, удалить (по умолчанию
`fesmu_at`). «Роли» и «Авторизация» — только для роли ADMIN (и в меню, и в api).

## Роли и разделы

Роли назначаются в MDM (Администрирование → Роли). Раскладка одна для api
(`internal/app/app.go`, `Interceptor.Access`) и фронта
(`shared/config/access.ts`, меню `widgets/layout/sidebar/nav.ts`, маршруты `App.tsx`):

| Раздел | Роли |
|---|---|
| Профиль | все, кто вошёл (технические поля — только ADMIN) |
| Заказать справку, расписание (просмотр) | STUDENT |
| Тесты (конструктор, сессии) | TEACHER |
| Инфраструктура, инвентарь, заявки, люди, расписание (правка), залы, компьютерные классы, вакцинация, закупки, задолженность | STAFF |
| Библиотека: каталог, опубликованные методички, читалка | все, кто вошёл |
| Роли, Авторизация | ADMIN |

ADMIN проходит любую проверку. Сервис api, которого нет в карте, — только ADMIN.

**Права** — действия внутри раздела, выдаются конкретному человеку (Роли →
«Права»), у ADMIN есть все. Каталог: `shared/config/permissions.ts` и
`api/internal/auth/permissions.go`.

| Право | Что даёт |
|---|---|
| `certificate.view` — просмотр справок | раздел «Справки»: журнал заказов |
| `certificate.issue` — выдача справок | «Выдать»/«Печать» в журнале, «Сформировать за студента» |

Студент заказывает справку только на себя (api проверяет по токену).

## Библиотека (3.0)

Каталог изданий, методички по дисциплинам и позиции чтения — своя база
`library_db` (модуль `api/internal/modules/library`). Недоступна — не
работает только библиотека. В `.env`:

```
POSTGRES_HOST_LIBRARY=fesmu_core_library_db
POSTGRES_USER_LIBRARY=…
POSTGRES_PASSWORD_LIBRARY=…
POSTGRES_DB_LIBRARY=fesmu_core_library_db
```

База — `fesmu_core_library_db` из продового `docker-compose.yml`; порт наружу не
проброшен, api достаёт её только по `traefik-network`. Порт по умолчанию — 5432
(`POSTGRES_PORT_LIBRARY` — только если другой).

Экзаменационные тесты и их попытки хранятся отдельно от обычного банка в
`exam_test_db`. Обычный `docker compose up -d --build` в `apps/fesmu` сам
запускает `fesmu_core_exam_test_db` и ждёт PostgreSQL healthcheck перед API.
При первом запуске PostgreSQL создаёт базу, затем API автоматически применяет
`migrations/test`. Определение контейнера находится в продовом `docker-compose.yml`,
каталог данных прежний — `api/db/exam-test`. Порт БД не публикуется на хост.
API и контейнер БД получают одинаковые `EXAM_TEST_POSTGRES_USER`,
`EXAM_TEST_POSTGRES_PASSWORD`, `EXAM_TEST_POSTGRES_DB` из `.env` (без них —
локальные значения `root`, `pass`, `fesmu_core_exam_test_db`). Внутренний хост —
`fesmu_core_exam_test_db`, порт — 5432. Для рабочего окружения задайте пароль
до первого запуска: изменение `.env` не меняет пароль роли в существующей БД.
Локальный `make dev-up` использует базу `fesmu_exam_tests`.

Файлы хранит сервис files (`PACKAGE_FILES`): издания — `library/books`,
рисунки и вложения методичек — `library/manuals` (по `FileType`). Нужен files
с миграцией `00002_files_on_disk` (dvgmu_apps, release/3.0).

Читать может любой, кто вошёл; менять — по доступам: `library.post` —
издания каталога, `manuals.post` — писать и публиковать методички.

## При вливании release/3.0 в main

Ключи сервисов сменились (`fesmu_core_app` → `core_app`, `fesmu_core_api` →
`core_api`), имена контейнеров прода прежние. Первый деплой прода:
`docker compose up -d --build --remove-orphans`.

## Запуск prod и local

Из `apps/fesmu` обычный `docker compose up -d --build` запускает прод:
API, веб и все шесть БД. Их имена и каталоги `api/db/*` сохранены; отдельный
запуск файла баз не требуется. Базы не публикуют порты на хост.
Корневой `make up SERVICES=fesmu` использует только этот compose.

`docker compose -f docker-compose.dev.yml up -d --build` запускает локальный
портал `fesmu_local` (тот же стек, что `make dev-up`), с adfs-mock и отдельным
томом `fesmu_local_pgdata`. Он не передаёт продовый `.env` контейнерам и не монтирует `api/db`.
Веб: http://localhost:18300, API: http://localhost:18200.

В «Доступах» экзамены включаются отдельным разделом «Экзаменационное тестирование»:
просмотр — `exam_tests.fetch`, изменение — `exam_tests.post` (включает просмотр).
Ранее выданные права `tests.*` остаются правами обычного банка; доступ к экзаменам
нужно выдать отдельно. У ADMIN по-прежнему есть доступ ко всем разделам.

## Одна открытая ссылка для компьютерного класса

На всех компьютерах открывается `<домен портала>/exam-testing` без входа в ЛК.
Ввод номера зачётной книжки, выбор назначенного экзамена, прохождение
и результат работают на этом же адресе. Завершённая попытка сохраняется на сервере;
следующий студент за тем же компьютером регистрирует новую попытку.

В ЛК: импортировать экзамен → меню теста «Открыть доступ» → задать параметры
и получателей (курс, группа или студенты из MDM), затем открыть доступ. На публичной
странице появляются только назначенные этому студенту открытые сейчас экзамены
(с учётом времени начала/окончания). Закрытие сессии убирает её из публичного списка;
список обновляется каждые 30 секунд, старт дополнительно проверяет доступ на сервере.
Если для теста открыто несколько сессий, каталог предлагает последнюю доступную.
Общая ссылка отображается вверху банка. Все экзаменационные кнопки ссылки и QR
ведут на эту общую страницу; старые ссылки на конкретные сессии продолжают работать.

Подробности назначения по UUID и query-фильтров MDM: [EXAM_ASSIGNMENTS.md](../../../docs/EXAM_ASSIGNMENTS.md).
