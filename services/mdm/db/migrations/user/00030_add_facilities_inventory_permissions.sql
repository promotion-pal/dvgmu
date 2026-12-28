-- +goose Up
ALTER TABLE user_permissions DROP CONSTRAINT IF EXISTS user_permissions_permission_check;
ALTER TABLE user_permissions ADD CONSTRAINT user_permissions_permission_check
    CHECK (permission BETWEEN 1 AND 34);

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Просмотр инфраструктуры', 'Просмотр корпусов, этажей и кабинетов.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, 31 FROM seeded_group ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Управление инфраструктурой', 'Просмотр и изменение справочника корпусов и кабинетов.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group
CROSS JOIN (VALUES (31::SMALLINT), (32::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Просмотр инвентаря', 'Просмотр объектов инвентарного учёта.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, 33 FROM seeded_group ON CONFLICT DO NOTHING;

WITH seeded_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Управление инвентарём', 'Просмотр и изменение объектов инвентарного учёта.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT seeded_group.id, granted.permission FROM seeded_group
CROSS JOIN (VALUES (33::SMALLINT), (34::SMALLINT)) AS granted(permission)
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM permission_groups
WHERE name IN ('Просмотр инфраструктуры', 'Управление инфраструктурой', 'Просмотр инвентаря', 'Управление инвентарём');
DELETE FROM user_permissions WHERE permission IN (31, 32, 33, 34);
DELETE FROM permission_group_permissions WHERE permission IN (31, 32, 33, 34);
ALTER TABLE user_permissions DROP CONSTRAINT IF EXISTS user_permissions_permission_check;
ALTER TABLE user_permissions ADD CONSTRAINT user_permissions_permission_check
    CHECK (permission BETWEEN 1 AND 30);
