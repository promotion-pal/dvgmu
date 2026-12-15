-- +goose Up
WITH teacher_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Преподаватель текущего контроля', 'Доступ к текущим тестам своей кафедры из профиля сотрудника MDM.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT teacher_group.id, 12 FROM teacher_group
ON CONFLICT DO NOTHING;

WITH testing_group AS (
    INSERT INTO permission_groups(name, description)
    VALUES ('Отдел тестирования', 'Управление экзаменационными тестами и подтверждение результатов.')
    ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
    RETURNING id
)
INSERT INTO permission_group_permissions(permission_group_id, permission)
SELECT testing_group.id, permissions.permission
FROM testing_group
CROSS JOIN (VALUES (13::SMALLINT), (15::SMALLINT)) AS permissions(permission)
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM permission_groups
WHERE name IN ('Преподаватель текущего контроля', 'Отдел тестирования');
