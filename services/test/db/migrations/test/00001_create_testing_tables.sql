-- +goose Up
CREATE TABLE tests (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    test_type VARCHAR(16) NOT NULL CHECK (test_type IN ('current', 'exam')),
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE test_questions (
    id BIGSERIAL PRIMARY KEY,
    test_id BIGINT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    prompt TEXT NOT NULL,
    UNIQUE (test_id, position)
);
CREATE TABLE test_options (
    id BIGSERIAL PRIMARY KEY,
    question_id BIGINT NOT NULL REFERENCES test_questions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    text TEXT NOT NULL,
    is_correct BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (question_id, position)
);
CREATE UNIQUE INDEX one_correct_option_per_question ON test_options(question_id) WHERE is_correct;
CREATE TABLE test_sessions (
    id BIGSERIAL PRIMARY KEY,
    test_id BIGINT NOT NULL REFERENCES tests(id) ON DELETE RESTRICT,
    created_by_user_id BIGINT NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('supervised', 'self')),
    status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE test_session_groups (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    group_code TEXT NOT NULL,
    faculty TEXT NOT NULL DEFAULT '',
    specialty TEXT NOT NULL DEFAULT '',
    discipline TEXT NOT NULL DEFAULT '',
    semester TEXT NOT NULL DEFAULT '',
    UNIQUE (session_id, group_code)
);
CREATE INDEX test_session_groups_group_code_idx ON test_session_groups(group_code);
CREATE TABLE test_attempts (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL,
    group_code TEXT NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('in_progress', 'completed', 'expired')),
    started_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    correct_count INTEGER NOT NULL DEFAULT 0,
    total_count INTEGER NOT NULL DEFAULT 0,
    score_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
    UNIQUE (session_id, user_id)
);
CREATE INDEX test_attempts_session_idx ON test_attempts(session_id, started_at);
CREATE TABLE test_answers (
    id BIGSERIAL PRIMARY KEY,
    attempt_id BIGINT NOT NULL REFERENCES test_attempts(id) ON DELETE CASCADE,
    question_id BIGINT NOT NULL REFERENCES test_questions(id) ON DELETE RESTRICT,
    option_id BIGINT NOT NULL REFERENCES test_options(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (attempt_id, question_id)
);

-- +goose Down
DROP TABLE test_answers;
DROP TABLE test_attempts;
DROP TABLE test_session_groups;
DROP TABLE test_sessions;
DROP TABLE test_options;
DROP TABLE test_questions;
DROP TABLE tests;
