-- +goose Up
ALTER TABLE workload_items ADD COLUMN deleted_at timestamptz;
ALTER TABLE course_plans ADD COLUMN deleted_at timestamptz;
ALTER TABLE course_plans DROP CONSTRAINT course_plans_term_id_faculty_id_course_key;
CREATE UNIQUE INDEX course_plans_active_course_idx ON course_plans (term_id, faculty_id, course) WHERE deleted_at IS NULL;

-- +goose Down
ALTER TABLE workload_items ADD CONSTRAINT workload_items_no_removed CHECK (deleted_at IS NULL);
ALTER TABLE course_plans ADD CONSTRAINT course_plans_no_removed CHECK (deleted_at IS NULL);
ALTER TABLE course_plans ADD UNIQUE (term_id, faculty_id, course);
DROP INDEX course_plans_active_course_idx;
ALTER TABLE course_plans DROP COLUMN deleted_at;
ALTER TABLE workload_items DROP COLUMN deleted_at;
