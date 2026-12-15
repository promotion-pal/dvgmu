-- +goose Up
ALTER TABLE test_sessions
    DROP CONSTRAINT IF EXISTS test_sessions_target_scope_check;

ALTER TABLE test_sessions
    ADD CONSTRAINT test_sessions_target_scope_check
        CHECK (target_scope IN ('course', 'groups', 'student')),
    ADD COLUMN student_user_id BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN student_full_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_record_book VARCHAR(7) NOT NULL DEFAULT '',
    ADD COLUMN student_group_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_faculty TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_faculty_code INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN student_course INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN student_education_form TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_admission_year INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE test_sessions
    DROP CONSTRAINT IF EXISTS test_sessions_target_scope_check,
    ADD CONSTRAINT test_sessions_target_scope_check
        CHECK (target_scope IN ('course', 'groups')),
    DROP COLUMN student_user_id,
    DROP COLUMN student_full_name,
    DROP COLUMN student_record_book,
    DROP COLUMN student_group_code,
    DROP COLUMN student_faculty,
    DROP COLUMN student_faculty_code,
    DROP COLUMN student_course,
    DROP COLUMN student_education_form,
    DROP COLUMN student_admission_year;
