-- +goose Up
ALTER TABLE auth_identity_aliases
    ADD COLUMN login_type VARCHAR(32) NOT NULL DEFAULT 'record_book';

UPDATE auth_identity_aliases
SET login_type = 'email'
WHERE position('@' IN login) > 0;

-- +goose Down
ALTER TABLE auth_identity_aliases DROP COLUMN login_type;
