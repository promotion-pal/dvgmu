-- +goose Up
ALTER TABLE test_questions
    ADD COLUMN image_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

-- +goose Down
ALTER TABLE test_questions DROP COLUMN image_file_ids;
