-- +goose Up
ALTER TABLE test_sessions
    ADD COLUMN opens_at TIMESTAMPTZ,
    ADD COLUMN closes_at TIMESTAMPTZ,
    ADD CONSTRAINT test_sessions_availability_window_valid CHECK (
        (opens_at IS NULL AND closes_at IS NULL)
        OR (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at < closes_at)
    );

-- +goose Down
ALTER TABLE test_sessions DROP CONSTRAINT test_sessions_availability_window_valid;
ALTER TABLE test_sessions DROP COLUMN closes_at, DROP COLUMN opens_at;
