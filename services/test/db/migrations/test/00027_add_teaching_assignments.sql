-- +goose Up
CREATE TABLE test_teaching_assignments (
    subject_key TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    sector_ids JSONB NOT NULL CHECK (jsonb_typeof(sector_ids) = 'array'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE test_teaching_assignments;
