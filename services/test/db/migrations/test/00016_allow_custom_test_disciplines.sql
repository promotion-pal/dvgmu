-- +goose Up
-- Disciplines are supplied by the curriculum catalog and may be arbitrary names.
ALTER TABLE tests ALTER COLUMN discipline TYPE TEXT;
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_discipline_check;
ALTER TABLE tests ADD CONSTRAINT tests_discipline_check
    CHECK (char_length(btrim(discipline)) > 0);

-- +goose Down
-- Keep the widened constraint when rolling back: custom discipline values may
-- already be stored, and restoring the enum-only check would reject that data.
