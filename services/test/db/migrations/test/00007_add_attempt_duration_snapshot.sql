-- +goose Up
ALTER TABLE test_attempts
    ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 30;

UPDATE test_attempts AS attempts
SET duration_minutes = sessions.duration_minutes
FROM test_sessions AS sessions
WHERE sessions.id = attempts.session_id;

-- +goose Down
ALTER TABLE test_attempts DROP COLUMN duration_minutes;
