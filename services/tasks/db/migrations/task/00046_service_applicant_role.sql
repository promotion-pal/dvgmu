-- +goose Up
ALTER TABLE services ADD COLUMN applicant_role text NOT NULL DEFAULT 'all'
    CHECK (applicant_role IN ('all', 'student', 'staff', 'teacher'));

-- +goose Down
ALTER TABLE services DROP COLUMN applicant_role;
