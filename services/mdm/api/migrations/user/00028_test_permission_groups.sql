-- +goose Up
-- Existing groups with the same names keep their grants and members.
WITH new_groups AS (
    INSERT INTO user_permission_groups (name, description) VALUES
        ('Преподаватель текущего контроля', 'Доступ к текущим тестам своей кафедры из профиля сотрудника MDM.'),
        ('Отдел тестирования', 'Управление экзаменационными тестами и подтверждение результатов.')
    ON CONFLICT (name) DO NOTHING
    RETURNING id, name
)
INSERT INTO user_permission_group_permissions (group_id, permission)
SELECT new_groups.id, rights.permission
FROM new_groups JOIN (VALUES
    ('Преподаватель текущего контроля', 'test.current_manage'),
    ('Отдел тестирования', 'test.exam_manage'),
    ('Отдел тестирования', 'test.results_approve')
) AS rights(name, permission) USING (name);

-- +goose Down
-- Keep groups that administrators may have edited or assigned.
SELECT 1;
