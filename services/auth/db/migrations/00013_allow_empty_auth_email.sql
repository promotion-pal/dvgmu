-- +goose Up
UPDATE auth_identities SET email = NULL WHERE btrim(email) = '';
ALTER TABLE auth_identities ALTER COLUMN email DROP NOT NULL;

-- +goose Down
UPDATE auth_identities SET email = 'user-' || mdm_user_id || '@invalid.local' WHERE email IS NULL;
ALTER TABLE auth_identities ALTER COLUMN email SET NOT NULL;
