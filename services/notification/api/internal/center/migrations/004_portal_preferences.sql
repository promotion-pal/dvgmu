-- +goose Up
CREATE TABLE notification_portal_preferences (
    recipient_uuid text PRIMARY KEY,
    muted_categories jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(muted_categories) = 'array'),
    manual_read boolean NOT NULL DEFAULT false
);

-- +goose Down
DROP TABLE notification_portal_preferences;
