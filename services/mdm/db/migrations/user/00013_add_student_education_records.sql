-- +goose Up
ALTER TABLE students
    ADD COLUMN education JSONB NOT NULL DEFAULT '[]'::jsonb;

-- +goose Down
ALTER TABLE students DROP COLUMN education;
