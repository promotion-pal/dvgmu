-- +goose Up
ALTER TABLE test_sessions
    ADD COLUMN show_result BOOLEAN NOT NULL DEFAULT TRUE;

-- +goose Down
ALTER TABLE test_sessions
    DROP COLUMN show_result;
