# Schedula — учебное расписание

Нагрузка, датированные занятия, брони и заявки. [API](API.md) · [Интерфейс](FRONTEND.md) · [MVP](MVP.md) · [Полная приёмка](ACCEPTANCE.md) · [Проверки](AGENTS.md) · [Статус](../../schedule-work.md)

[Развёртывание ветки и разовая загрузка осени 2026](api/cmd/seed-autumn-2026/README.md) · черновики без аудиторий и преподавателей для пустого учебного года, проверки и ограничения исходных книг.

## Локальный запуск

Демо портала (18300), из корня. У [стенда лечебного дела 2026/27](test-stand/README.md) свой сидер и порт 18500.

```sh
make dev-up
make dev-seed
python3 -B dev/schedule-logins.py --seed
```

[Демо-пользователи](../../dev/adfs-mock/users.json) по очереди проверяют одну неделю декабря 2026.

1. `demo-scheduler` размещает практическое занятие 115-ЛД в шахматке по ссылке скрипта.
2. `demo-department-head` назначает аудиторию и `demo-biochemistry`. Затем `demo-scheduler` публикует пару в [календаре](http://localhost:18300/lk/schedula).
3. Пара видна преподавателю и `demo-student-1`, `demo-student-2`, скрыта от `demo-instructor-2`, `demo-student-3`.

Другие режимы [скрипта](../../dev/schedule-logins.py) запускайте отдельно. Без аргументов он проверяет часы, ID, личные календари, перенос и отмену в контрольном семестре. `--demo` добавляет данные и публичный архив, `--seed-plan-rosters` — составы групп демопланов в MDM.

Логи — `docker compose -f dev/docker-compose.yml logs schedula schedula-db api`.

## Границы и слои

[Шлюз](../../apps/fesmu/api/internal/modules/schedula/module.go) передаёт токен и UUID пользователя, [Connect](api/internal/grpc) проверяет допуск к RPC, [сервис](api/internal/service) — доступ к объекту и правила записи. MDM ведёт права, кафедры и зачисления, [Facilities](../facilities/README.md) — площадки и помещения. Schedula хранит локальную копию и датированные назначения в подгруппы.

## Контейнер и конфигурация

[Стенд](../../docs/stand.md) с общим `STAND` обновляйте по порядку — Facilities → `./stand.sh schedula up -d --build` из корня → API и веб портала.

- Шлюз регистрирует маршруты только с `PACKAGE_SCHEDULA` и общим `SCHEDULA_INTERNAL_TOKEN`.
- [Compose](docker-compose.yml) требует `traefik-network`, отдельный том PostgreSQL, `POSTGRES_PASSWORD`, `SCHEDULA_INTERNAL_TOKEN`, `PACKAGE_MDM`, `PACKAGE_FACILITIES`, `FACILITIES_INTERNAL_TOKEN`.
- `SCHEDULA_PUBLIC_ARCHIVE_TERMS` — ID открытых семестров через запятую, пусто — архив закрыт.
- `SCHEDULA_LECTURE_HALL_IDS` — ID учебных помещений Facilities без кафедры через запятую, пусто — лекции без зала.
- Для [уведомлений расписания](../../docs/PORTAL_NOTIFICATIONS.md#расписание) задайте `PACKAGE_NOTIFICATION` и общий с notification `INBOX_SCHEDULA_TOKEN`. Для пилота укажите UUID получателей в `INBOX_PILOT_UUIDS`. Миграции 00045–00049 применяются при старте Schedula. Почта и MAX настраиваются в notification.

Без Docker — `go run ./cmd` из `services/schedula/api` с `DB_*`, токеном Schedula и `PACKAGE_MDM`. Для синхронизации нужны обе переменные Facilities. [По умолчанию](api/internal/config/config.go) порт 4000, Asia/Vladivostok. На старте применяются [миграции Goose](api/migrations). `GET /healthz` проверяет только БД (204/503).

## Зачем пока нужен старый ScheduleService

В меню кабинета «Календарь занятий» ведёт на `/lk/schedula`. Страницы прежнего [ScheduleService](../../apps/fesmu/api/contract/fesmu/service/v1/schedule.service.proto) скрыты из меню и доступны по прямым ссылкам с прежними правами. Публичное расписание открывается на `/schedule`, личное — на `/lk/my/schedule`, редактор и экспорт — на `/lk/study/schedule`.

На `/schedule/collect` по-прежнему можно без входа отправить занятие через [ScheduleCollectService](../../apps/fesmu/api/contract/fesmu/service/v1/schedule_collect.service.proto). [Групповая подписка ICS](FRONTEND.md#подписка-на-календарь) использует только публичный архив Schedula.

До отключения сверьте потребителей по логам. На пилоте проверьте перенос или согласуйте архивное чтение с сохранением ID, дат, групп, циклов, выгрузок и QR. При переключении закройте запись, сверьте последние правки и восстановление маршрутов. Удаление архива согласуйте отдельно.

## Для независимой проверки следующим агентом

- [ ] Декабрь — перетащить другую позицию в ячейку, сверить длительность с перерывами и баланс до подтверждения, после записи и снятия.
- [ ] Узкий экран — границы серии, стрелки обоих режимов, размеры таблицы при показе причины недоступности. Подгруппа — ручная численность и возврат из редактора черновика к ячейке.
- [ ] Повторить все шесть сценариев MVP в отдельном семестре по контрольным ID и часам, проверить две подгруппы, прямую ссылку и закрытость семестра в публичном календаре и ICS.
