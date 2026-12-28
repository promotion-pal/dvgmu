-- +goose Up
WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Просмотр расписания', 'Просмотр расписания и календарей.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, 20 FROM seeded_group
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Личное расписание сотрудника', 'Просмотр назначенных занятий сотрудника в личном календаре.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, 30 FROM seeded_group
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Редактор расписания', 'Создание и редактирование черновиков расписания.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (21::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Публикация расписания', 'Публикация подготовленного расписания.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (22::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Согласование расписания', 'Рассмотрение изменений и запросов на перенос занятий.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (23::SMALLINT), (29::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Назначение занятий кафедры', 'Назначение преподавателей, аудиторий и времени для кафедральных занятий.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (24::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Справочники расписания', 'Управление справочниками, учебными планами и настройками расписания.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (25::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Отчёты расписания', 'Просмотр отчётов и состояния заполнения расписания.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (26::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Обратная связь по расписанию', 'Просмотр обращений и отзывов по занятиям.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (27::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Проверка расписания', 'Поиск доступных слотов и проверка вариантов размещения.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group CROSS JOIN (VALUES (20::SMALLINT), (28::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM permission_groups
WHERE name IN (
    'Просмотр расписания', 'Личное расписание сотрудника', 'Редактор расписания',
    'Публикация расписания', 'Согласование расписания', 'Назначение занятий кафедры',
    'Справочники расписания', 'Отчёты расписания', 'Обратная связь по расписанию',
    'Проверка расписания'
);
