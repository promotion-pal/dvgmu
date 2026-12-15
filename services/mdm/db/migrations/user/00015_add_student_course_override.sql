-- +goose Up
ALTER TABLE students
 ADD COLUMN course_override SMALLINT
 CHECK (course_override BETWEEN 1 AND 6);

-- +goose Down
ALTER TABLE students DROP COLUMN course_override;
