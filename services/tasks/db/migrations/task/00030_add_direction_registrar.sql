-- +goose Up
ALTER TABLE direction_access
    DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN ('assigner', 'executor', 'registrar'));

-- +goose Down
DELETE FROM direction_access WHERE role = 'registrar';

ALTER TABLE direction_access
    DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN ('assigner', 'executor'));
