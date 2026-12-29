-- +goose Up
ALTER TABLE auth_identities
    ADD COLUMN student_password_set BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE auth_identities AS identity
SET student_password_set = FALSE
WHERE EXISTS (
    SELECT 1
    FROM auth_identity_aliases AS alias
    WHERE alias.mdm_user_id = identity.mdm_user_id
      AND alias.login_type = 'record_book'
);

CREATE TABLE auth_student_activations (
    mdm_user_id BIGINT PRIMARY KEY REFERENCES auth_identities(mdm_user_id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    email VARCHAR(320) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX auth_student_activations_expires_at_idx ON auth_student_activations(expires_at);

-- +goose Down
DROP TABLE auth_student_activations;
ALTER TABLE auth_identities DROP COLUMN student_password_set;
