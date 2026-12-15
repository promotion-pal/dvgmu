-- +goose Up
ALTER TABLE tests ADD COLUMN gia_section_quotas JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE test_sessions ADD COLUMN gia_random_per_student BOOLEAN NOT NULL DEFAULT FALSE;

-- +goose Down
ALTER TABLE test_sessions DROP COLUMN gia_random_per_student;
ALTER TABLE tests DROP COLUMN gia_section_quotas;
