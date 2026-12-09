-- +goose Up
ALTER TABLE faculties DROP COLUMN senior_from;

-- +goose Down
ALTER TABLE faculties ADD COLUMN senior_from integer NOT NULL DEFAULT 4 CHECK (senior_from BETWEEN 1 AND 6);
