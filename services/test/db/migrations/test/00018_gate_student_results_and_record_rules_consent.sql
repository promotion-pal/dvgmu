-- +goose Up
ALTER TABLE test_sessions
    ADD COLUMN results_approved BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE test_sessions
    ALTER COLUMN results_approved SET DEFAULT FALSE;

ALTER TABLE test_attempts
    ADD COLUMN rules_accepted_at TIMESTAMPTZ;

UPDATE test_attempts
SET rules_accepted_at = started_at
WHERE rules_accepted_at IS NULL;

ALTER TABLE test_attempts
    ALTER COLUMN rules_accepted_at SET NOT NULL;

-- +goose Down
ALTER TABLE test_attempts
    DROP COLUMN rules_accepted_at;

ALTER TABLE test_sessions
    DROP COLUMN results_approved;
