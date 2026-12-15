-- +goose Up
ALTER TABLE test_sessions
    ADD COLUMN question_count INTEGER NOT NULL DEFAULT 0;

UPDATE test_sessions AS sessions
SET question_count = (
    SELECT COUNT(*)
    FROM test_questions AS questions
    WHERE questions.test_id = sessions.test_id
);

ALTER TABLE test_sessions
    ADD CONSTRAINT test_sessions_question_count_positive CHECK (question_count > 0);

ALTER TABLE test_attempts
    ADD COLUMN question_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

-- +goose Down
ALTER TABLE test_attempts DROP COLUMN question_ids;
ALTER TABLE test_sessions DROP CONSTRAINT test_sessions_question_count_positive;
ALTER TABLE test_sessions DROP COLUMN question_count;
