# Корпус № 1 и черновики осени 2026 на рабочей установке

Оператор выполняет блоки по отдельности после согласования окна и данных с учебным отделом. Сначала пройдите весь сценарий на изолированной копии с её MDM. При ошибке или расхождении остановитесь до выяснения причин. Инструкция не подтверждает состояние рабочей БД, доступность групп или разрешение на запись.

**Запрещены на проде** `dev/seed.sh` (тестовые пользователи, перезапись кадровых данных), `make dev-seed`, `make test-seed` (сброс тестовых томов), `dev/schedule-logins.py`, `services/schedula/test-stand/*` и локальный `services/facilities/seed-local.sh`.

## 1. Подготовка и резервирование

Одна сессия Bash из корня чистого согласованного коммита, Go 1.26.4+, клиент PostgreSQL, доступ к обеим БД помещений, БД расписания, БД и внутреннему API MDM. Через хранилище секретов задайте `PGSERVICEFILE` с профилями `portal` (InfrastructureDB), `facilities`, `mdm`, `schedula` и защищённый `PGPASSFILE` с правами 0600. Это локальные имена профилей для примера. Используйте чистое окружение без других настроек подключения PostgreSQL. В каждом профиле явно задайте сервер, порт, пользователя, базу и параметры TLS. Задайте `PACKAGE_MDM` (внутренний URL) и `SCHEDULA_PUBLIC_ARCHIVE_TERMS` как у сервера, включая пустую строку при отсутствии архивов. Не передавайте пароли в командной строке, не включайте трассировку.

```bash
set -euo pipefail
umask 077
changes=$(git status --porcelain)
test -z "$changes"
: "${PGSERVICEFILE:?}" "${PGPASSFILE:?}" "${PACKAGE_MDM:?}" "${SCHEDULA_PUBLIC_ARCHIVE_TERMS?}"
export PGSERVICEFILE PGPASSFILE PACKAGE_MDM SCHEDULA_PUBLIC_ARCHIVE_TERMS
unset PGSERVICE PGDATABASE PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGOPTIONS
export ROOM_IMPORT_PORTAL_DSN='service=portal' ROOM_IMPORT_FACILITIES_DSN='service=facilities'
export SCHEDULA_SEED_DSN='service=schedula'
ARCHIVE=$(mktemp -d "$HOME/real-seeds.XXXXXXXX")
git rev-parse HEAD | tee "$ARCHIVE/revision"
(cd apps/fesmu/api && go build -mod=readonly -o "$ARCHIVE/import-rooms" ./cmd/import-rooms)
(cd services/schedula/api && go build -mod=readonly -o "$ARCHIVE/autumn" ./cmd/seed-autumn-2026)
seed_sql() { PGSERVICE="$1" psql -X -v ON_ERROR_STOP=1; }
for db in portal facilities mdm schedula; do
  seed_sql "$db" <<< 'SELECT current_database(), inet_server_addr(), inet_server_port();'
done
```

Сверьте SHA и адреса всех целей. Остановите запись и синхронизации, включая фоновые задачи. До миграций сохраните согласованные копии с историей, включая прочие БД, которые обновит штатная выкладка. Храните каталог `$ARCHIVE` вне Git как конфиденциальные данные. Для проверки восстановления заранее подготовьте четыре **пустые изолированные** БД с отдельными профилями `verify_portal`, `verify_facilities`, `verify_mdm`, `verify_schedula`. Убедитесь, что они не указывают на рабочие БД.

```bash
for db in portal facilities mdm schedula; do
  PGSERVICE="$db" pg_dump -Fc -f "$ARCHIVE/$db.dump"
  pg_restore --exit-on-error --no-owner -d "service=verify_$db" "$ARCHIVE/$db.dump"
done
```

## 2. Миграции и MDM

При закрытом доступе штатно обновите API MDM и Facilities, затем Schedula и портал. Goose запускается при старте каждого API. Сверьте журналы и версии в порядке ниже. До обновления портала устраните дубли календарей компьютерных классов по регистру и пробелам. Сохраните InfrastructureDB и её миграции, старый сервис включать не нужно. Если Schedula уже содержит помещения, дождитесь первичной синхронизации с Facilities и используйте сценарий действующего каталога. На время импорта вновь остановите все записи и синхронизации, оставьте доступным чтение MDM.

```bash
seed_sql mdm <<< 'SELECT max(version_id) FROM goose_db_version_user WHERE is_applied;'
for db in facilities schedula portal; do
  seed_sql "$db" <<< 'SELECT max(version_id) FROM goose_db_version WHERE is_applied;'
done
```

Для этой версии ожидаются MDM **29**, Facilities **10**, Schedula **41**, InfrastructureDB **20261223120000**. Загрузка расписания читает через `UserDirectoryFetch` активные студенческие группы. Нужны все 231 с корректными курсами, направлениями и ненулевым числом студентов. При расхождениях исправьте источник MDM до загрузки.

В `services/mdm/api/seeds/employee-roster.csv` 841 назначение, из них 343 строки по должностям 7, 74, 76, 82, 83, 138, 145, 171 при «кафедр» в `department_title` без учёта регистра. Они покрывают 45 кодов, включая все 13 кафедр помещений и 42 расписания. Это число назначений, уникальность людей и связь с живыми аккаунтами не установлены. Миграция 23 создаёт таблицу. Безопасный отдельный продовый импорт с проверкой личности не подтверждён. Пропустите кадровую загрузку, не сопоставляйте людей по одному ФИО, не создавайте учётки и не назначайте преподавателей.

## 3. Facilities

Для пустого каталога или обновления прежнего полного сида `building-1-legacy` рассчитайте план без записи. Для произвольного действующего каталога **пропустите этот блок и его применение**. Следуйте разделу «Действующий каталог» в `services/facilities/README.md`. Обычный перенос и `-create-missing` учебные признаки по «ЭКРАНУ» не проставляют.

```bash
rooms() { (cd apps/fesmu/api && "$ARCHIVE/import-rooms" "$@"); }
rooms -seed -manifest "$ARCHIVE/rooms-preview.json"
```

Проверьте `sources=207 linked=207`, 208 контуров на пяти этажах (два у № 205), нули в Ambiguous и Unmatched. На чистой установке `create_site=true create=207`, при обновлении `create_site=false create=0` и до 63 уточнений нетронутых карточек. Сверьте `Links`, `Assets` и назначения инвентаря. Только после проверки выполните запись и повторный расчёт.

```bash
rooms -seed -apply -manifest "$ARCHIVE/rooms-apply-01.json"
rooms -seed -manifest "$ARCHIVE/rooms-after.json"
seed_sql facilities <<'SQL'
SELECT count(*) AS rooms,
 count(*) FILTER (WHERE details->>'purpose'='ROOM_PURPOSE_TEACHING') AS teaching,
 count(details#>>'{departments,ids,0}') AS linked,
 count(DISTINCT details#>>'{departments,ids,0}') AS departments,
 count(*) FILTER (WHERE details ? 'capacity') AS capacities
FROM room_current WHERE NOT archived AND details->>'siteId'='building-1-legacy';
SQL
```

Повтор без изменений даёт 207 связей, `create=0 update=0 orphan_links=0`. Для чистого корпуса ожидайте **207 / 63 / 58 / 13 / 0**. Пять учебных помещений без кафедры, у 144 назначение неизвестно. Не подставляйте вместимость. Ручные изменения могут изменить итоги. После возобновления синхронизации проверьте реестр и карту.

## 4. Schedula

Учебный год 01.09.2026–31.08.2027, окно сида по 31.01.2027, фактические занятия **01.09.2026–25.01.2027**. CSV встроен в бинарник. Сверьте его и спорные позиции из `services/schedula/api/cmd/seed-autumn-2026/time-conflicts.md` с учебным отделом. Перед записью согласуйте версию книги циклов. У проверенной локальной копии SHA-256 начинается с `af797067`, в README сида указан `87ab27d7`. Сид не запрашивает Facilities. Совпадения названий, вместимость и назначения помещений ему не нужны.

```bash
seed_sql schedula <<'SQL'
SELECT t.id, t.date_from, t.date_to,
 (SELECT count(*) FROM course_plans WHERE term_id=t.id) AS plans,
 (SELECT count(*) FROM workload_items WHERE term_id=t.id) AS items,
 (SELECT count(*) FROM events WHERE term_id=t.id) AS events
FROM terms t WHERE academic_year=2026;
SQL
```

Год отсутствует либо пуст, все три счётчика равны нулю, включая удалённые записи. Убедитесь, что 1 сентября не входит в другой период. Код года (по умолчанию `schedula-2026-2027`) не входит в публичные архивы. Команда добавляет недостающие неучебные дни 04.11 и 31.12–08.01 в общий календарь. Обе попытки блокируют запись, требуют прав на запись и `ANALYZE`. Лимит каждой 10 минут. Проба создаёт данные в транзакции и откатывает её.

```bash
"$ARCHIVE/autumn" | tee "$ARCHIVE/preview.txt"
```

Проверьте сообщение об откате, 231 группу, 178 дисциплин, 3 533 позиции, 964 цикла и **29 958 черновиков**, в сентябре 5 941. Оба счётчика без назначений равны 29 958. Без дат остаются 48 занятий на **127 академических часов**. По группам CLI показывает **129 ч.** из 119 292, размещено 119 163. Общая двухчасовая лекция BU23 учитывается отдельно для 11101 и 11102. Не добавляйте даты или назначения. После согласования выполните один раз.

```bash
"$ARCHIVE/autumn" -apply | tee "$ARCHIVE/apply.txt"
seed_sql schedula <<'SQL'
SELECT count(*) AS total, min(e.date), max(e.date), count(DISTINCT e.cycle_id) AS cycles,
 count(*) FILTER (WHERE e.status IS DISTINCT FROM 1 OR e.deleted_at IS NOT NULL OR e.room_id IS NOT NULL
   OR e.lecture_hall_assigned OR EXISTS (SELECT FROM event_rooms r WHERE r.event_id=e.id)
   OR e.instructor_id IS DISTINCT FROM '' OR e.other_instructors IS NOT NULL OR e.shared_resources IS NOT NULL
   OR (e.cycle_id IS NOT NULL AND jsonb_strip_nulls(c.resources)
       IS DISTINCT FROM '{"InstructorID":""}'::jsonb)) AS violations
FROM events e JOIN terms t ON t.id=e.term_id LEFT JOIN cycles c ON c.id=e.cycle_id
WHERE t.academic_year=2026;
SELECT count(*) AS items, count(*) FILTER (WHERE w.instructor_id IS DISTINCT FROM '') AS assigned
FROM workload_items w JOIN terms t ON t.id=w.term_id WHERE t.academic_year=2026;
SELECT count(DISTINCT a->>'Group') AS groups, count(*) AS attendances
FROM events e JOIN terms t ON t.id=e.term_id
CROSS JOIN LATERAL jsonb_array_elements(e.audiences) a WHERE t.academic_year=2026;
SQL
```

Сверьте фиксацию, диапазон дат, числа событий, циклов и позиций, 231 группу и 38 353 участия групп. `violations=0 assigned=0`. До открытия доступа проверьте черновики отдела на `/lk/schedula/planner` и отсутствие этих событий у студента, в публичном календаре и ICS. Публикация не входит в загрузку. Повторный запуск на заполненном году запрещён, даже для пробы.

## 5. Если произошёл сбой

- Оставьте запись закрытой. При потере связи проверьте состояние БД до повтора. Сохраните текущее состояние и все манифесты, включая первый при ошибке. Facilities фиксируется раньше портала. При частичной фиксации заново проверьте `-seed` с новым файлом, после восстановления связей повторите расчёт уточнений.
- Для отмены подтверждённых переносов в обратном порядке сначала проверьте `rooms -rollback "$ARCHIVE/rooms-apply-01.json"`, после сверки выполните ту же команду с `-apply`. Возвращаются назначения и связи портала. Карточки, корпус и новые ревизии уточнений остаются.
- У Schedula нет отмены после фиксации. Для точного отката восстановите согласованный набор в отдельные пустые БД как в шаге 1, учтите последующие изменения, проверьте данные, права и совместимость версии сервисов, затем переключите подключения. Не удаляйте строки расписания вручную.
