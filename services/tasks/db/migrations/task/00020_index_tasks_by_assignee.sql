-- +goose Up
CREATE INDEX tasks_assignee_created_uuid_idx ON tasks (assignee_uuid, created_at, uuid);

-- +goose Down
DROP INDEX tasks_assignee_created_uuid_idx;
