-- +goose Up
ALTER TABLE workload_items ALTER COLUMN instructor_id SET DEFAULT '';

-- +goose Down
ALTER TABLE workload_items ALTER COLUMN instructor_id DROP DEFAULT;
