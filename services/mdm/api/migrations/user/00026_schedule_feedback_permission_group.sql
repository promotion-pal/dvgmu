-- +goose Up
WITH new_group AS (
    INSERT INTO user_permission_groups (name, description)
    VALUES ('Расписание: отзывы о занятиях', 'Просмотр оценок и жалоб. Назначается деканам и проректору по учебной работе')
    ON CONFLICT (name) DO NOTHING
    RETURNING id
)
INSERT INTO user_permission_group_permissions (group_id, permission)
SELECT id, 'schedule_feedback.fetch' FROM new_group;

-- +goose Down
SELECT 1;
