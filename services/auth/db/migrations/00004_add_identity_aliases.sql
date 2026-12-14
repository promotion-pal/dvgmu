-- +goose Up
CREATE TABLE auth_identity_aliases (
    id BIGSERIAL PRIMARY KEY,
    mdm_user_id BIGINT NOT NULL REFERENCES auth_identities(mdm_user_id) ON DELETE CASCADE,
    login VARCHAR(255) NOT NULL UNIQUE
);

-- +goose Down
DROP TABLE auth_identity_aliases;
