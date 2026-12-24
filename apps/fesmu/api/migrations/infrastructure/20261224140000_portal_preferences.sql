-- +goose Up
-- NULL means never configured. An empty array is an explicit user choice.
CREATE TABLE portal_preferences (
    user_uuid uuid NOT NULL,
    role integer NOT NULL,
    favorites jsonb,
    quick_actions jsonb,
    PRIMARY KEY (user_uuid, role)
);

-- +goose Down
DROP TABLE portal_preferences;
