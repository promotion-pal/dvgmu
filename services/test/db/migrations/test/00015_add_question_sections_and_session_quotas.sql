-- +goose Up
ALTER TABLE test_questions
    ADD COLUMN section TEXT NOT NULL DEFAULT '';

CREATE TABLE test_session_section_quotas (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    section TEXT NOT NULL,
    question_count INTEGER NOT NULL CHECK (question_count >= 0),
    CONSTRAINT test_session_section_quotas_session_section_unique UNIQUE (session_id, section)
);

CREATE INDEX idx_test_session_section_quotas_session_id ON test_session_section_quotas(session_id);

-- +goose Down
DROP TABLE test_session_section_quotas;
ALTER TABLE test_questions DROP COLUMN section;
