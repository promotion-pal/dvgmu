-- +goose Up
CREATE TABLE test_session_students (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL,
    full_name TEXT NOT NULL,
    record_book VARCHAR(7) NOT NULL,
    group_code TEXT NOT NULL DEFAULT '',
    faculty TEXT NOT NULL DEFAULT '',
    faculty_code INTEGER NOT NULL DEFAULT 0,
    course INTEGER NOT NULL DEFAULT 0,
    education_form TEXT NOT NULL DEFAULT '',
    admission_year INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT test_session_students_session_user_unique UNIQUE (session_id, user_id)
);

CREATE INDEX idx_test_session_students_session_id ON test_session_students(session_id);
CREATE INDEX idx_test_session_students_user_id ON test_session_students(user_id);

-- +goose Down
DROP TABLE test_session_students;
