-- +goose Up
ALTER TABLE users ADD COLUMN import_source_key VARCHAR(120);
CREATE UNIQUE INDEX users_import_source_key_unique ON users(import_source_key);
CREATE TABLE employee_seed_users (
    source_key VARCHAR(120) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employee_id BIGINT UNIQUE REFERENCES employees(id) ON DELETE CASCADE
);

-- +goose Down
SELECT 1;
