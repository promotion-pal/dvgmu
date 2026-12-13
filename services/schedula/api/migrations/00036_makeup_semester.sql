-- +goose Up
ALTER TABLE events ADD COLUMN makeup_semester integer NOT NULL DEFAULT 0
    CHECK (makeup_semester = 0 OR (subject_id IS NULL AND makeup_semester IN (1, 2)));

-- +goose Down
ALTER TABLE events DROP COLUMN makeup_semester;
