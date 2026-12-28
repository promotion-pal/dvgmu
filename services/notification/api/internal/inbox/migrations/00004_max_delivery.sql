-- +goose Up
ALTER TABLE notification_channels
    ADD COLUMN paused_at timestamptz,
    ADD COLUMN bot_event_at timestamptz;

CREATE TABLE notification_max_limits (
    address_hash bytea PRIMARY KEY,
    next_at timestamptz NOT NULL
);

-- +goose Down
DROP TABLE notification_max_limits;
ALTER TABLE notification_channels DROP COLUMN bot_event_at, DROP COLUMN paused_at;
