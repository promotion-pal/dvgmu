-- +goose Up
ALTER TABLE direction_access DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN
    ('assigner','executor','registrar','priority_editor','deadline_editor','registry_reader','registry_export'));
ALTER TABLE task_group_grants DROP CONSTRAINT task_group_grants_role_check,
    ADD CONSTRAINT task_group_grants_role_check CHECK (role IN
    ('view','assigner','executor','registrar','priority_editor','deadline_editor','registry_reader','registry_export'));

-- +goose Down
-- Revoke the new grants before rolling back. Never silently discard grants.
ALTER TABLE direction_access DROP CONSTRAINT direction_access_role_check,
    ADD CONSTRAINT direction_access_role_check CHECK (role IN
    ('assigner','executor','registrar','priority_editor','deadline_editor'));
ALTER TABLE task_group_grants DROP CONSTRAINT task_group_grants_role_check,
    ADD CONSTRAINT task_group_grants_role_check CHECK (role IN
    ('view','assigner','executor','registrar','priority_editor','deadline_editor'));
