-- +goose Up
ALTER TABLE tasks ADD COLUMN assignee_uuid UUID;

-- +goose Down
ALTER TABLE tasks DROP COLUMN assignee_uuid;
