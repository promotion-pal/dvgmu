-- +goose Up
CREATE TABLE notification_grants (
    user_uuid text PRIMARY KEY,
    full_name text NOT NULL,
    scope bytea NOT NULL,
    granted_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE notification_grants;
