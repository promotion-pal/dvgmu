-- +goose Up
CREATE INDEX events_audiences_idx ON events USING gin (audiences jsonb_path_ops) WHERE deleted_at IS NULL;

-- +goose Down
DROP INDEX events_audiences_idx;
