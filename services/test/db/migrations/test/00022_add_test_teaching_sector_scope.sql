-- +goose Up
ALTER TABLE tests
    ADD COLUMN teaching_sector_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

-- +goose Down
ALTER TABLE tests DROP COLUMN teaching_sector_ids;
