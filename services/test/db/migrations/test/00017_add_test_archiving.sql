-- +goose Up
ALTER TABLE tests ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE test_sessions ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX idx_tests_archived ON tests (archived);
CREATE INDEX idx_test_sessions_archived ON test_sessions (archived);

-- +goose Down
DROP INDEX IF EXISTS idx_test_sessions_archived;
DROP INDEX IF EXISTS idx_tests_archived;
ALTER TABLE test_sessions DROP COLUMN archived;
ALTER TABLE tests DROP COLUMN archived;
