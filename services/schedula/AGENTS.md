# Работа над Schedula

Соблюдай [корневые ограничения](../../AGENTS.md) на общие файлы и прежний ScheduleService. Обновляй [статус и проверки](../../schedule-work.md). Для сводки читай до «Требуется проверка другим чатом», далее выбирай пункты по теме.

- Шлюз подтверждает личность, MDM ведёт права и группы, Facilities — помещения. [gRPC](api/internal/grpc) проверяет допуск к RPC, [сервис](api/internal/service) — доступ к объекту. При изменении прав проверь обычными учётками прямой RPC, закрытую и публичную выдачу с метаданными, ссылку и групповую ICS.
- Подбор, размещение и публикация — в сервисе по [API.md](API.md). Статус и ревизию проверяй внутри `Storage.Write`. Для БД добавляй [миграцию](api/migrations).
- [Портал](FRONTEND.md) берёт действия из `ScheduleFetch`, состояние из URL. Фильтры нагрузки — `CommonFilterSelect` с `searchable`. Проверь широкий и узкий экран без записи.

## Проверки по области изменения

- `services/schedula/api` — календарь `go test ./internal/service`, запись, миграции, права и RPC `go test -count=1 -v ./...`. Для интеграции задай `SCHEDULA_TEST_DSN` отдельной PostgreSQL с правом создания схем.
- `apps/fesmu/api` — шлюз `go test ./internal/modules/schedula`.
- `apps/fesmu/web` — URL и ICS `node --test tests/schedula-calendar.test.ts tests/calendar-feed.test.ts`, виджеты и маршруты `pnpm build` и ESLint изменённых файлов.
- Корень — структура `.claude/skills/fesmu-architecture/scripts/check.sh`. Для RPC меняй совместимо proto владельца, выполни `make proto`, проверь Go и TS. `make proto-check` сравнивает с индексом.
- Сквозная проверка — [запуск](README.md#локальный-запуск) и [MVP](MVP.md#приёмка-первой-версии).
