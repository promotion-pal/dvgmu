-- +goose Up
ALTER TABLE tests ADD COLUMN variant_source_test_id BIGINT NOT NULL DEFAULT 0;
CREATE INDEX idx_tests_variant_source_test_id ON tests (variant_source_test_id) WHERE variant_source_test_id <> 0;

-- +goose Down
DROP INDEX IF EXISTS idx_tests_variant_source_test_id;
ALTER TABLE tests DROP COLUMN variant_source_test_id;
