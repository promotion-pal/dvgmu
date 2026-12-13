-- +goose Up
ALTER TABLE course_plans ADD COLUMN semester integer NOT NULL DEFAULT 0 CHECK (semester BETWEEN 0 AND 2);
DROP INDEX course_plans_active_course_idx;
CREATE UNIQUE INDEX course_plans_active_course_idx ON course_plans (term_id, faculty_id, course, semester) WHERE deleted_at IS NULL;

-- +goose Down
ALTER TABLE course_plans ADD CONSTRAINT course_plans_no_semesters CHECK (semester = 0);
DROP INDEX course_plans_active_course_idx;
CREATE UNIQUE INDEX course_plans_active_course_idx ON course_plans (term_id, faculty_id, course) WHERE deleted_at IS NULL;
ALTER TABLE course_plans DROP COLUMN semester;
