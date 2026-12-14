-- +goose Up
ALTER TABLE direction_access
    DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN ('assigner', 'executor', 'registrar', 'priority_editor', 'deadline_editor'));

-- +goose Down
DELETE FROM direction_access WHERE role IN ('priority_editor', 'deadline_editor');
ALTER TABLE direction_access
    DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN ('assigner', 'executor', 'registrar'));
