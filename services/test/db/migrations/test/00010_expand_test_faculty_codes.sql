-- +goose Up
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_faculty_code_check;
ALTER TABLE tests ADD CONSTRAINT tests_faculty_code_check
    CHECK (faculty_code IN (0, 10, 11, 20, 30, 40, 55, 56, 57, 60, 62, 64, 71));

-- +goose Down
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_faculty_code_check;
ALTER TABLE tests ADD CONSTRAINT tests_faculty_code_check
    CHECK (faculty_code IN (0, 10, 20, 30, 40, 71));
