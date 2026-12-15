-- +goose Up
ALTER TABLE students DROP COLUMN IF EXISTS needs_dormitory;

-- +goose Down
ALTER TABLE students ADD COLUMN needs_dormitory BOOLEAN NOT NULL DEFAULT false;
