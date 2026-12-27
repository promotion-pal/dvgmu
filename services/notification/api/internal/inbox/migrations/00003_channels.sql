-- +goose Up
CREATE TABLE notification_channels (
    recipient uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('email','max')),
    address text NOT NULL,
    verified_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (recipient,channel)
);
CREATE UNIQUE INDEX one_max_owner ON notification_channels(address) WHERE channel='max';

CREATE TABLE notification_preferences (
    recipient uuid NOT NULL,
    channel text NOT NULL,
    source text NOT NULL,
    PRIMARY KEY (recipient,channel,source),
    FOREIGN KEY (recipient,channel) REFERENCES notification_channels ON DELETE CASCADE
);

CREATE TABLE notification_link_tokens (
    recipient uuid NOT NULL,
    channel text NOT NULL,
    digest bytea NOT NULL,
    challenge bytea,
    address text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    attempts int NOT NULL DEFAULT 0,
    PRIMARY KEY (recipient,channel)
);
CREATE UNIQUE INDEX max_link ON notification_link_tokens(digest) WHERE channel='max';
CREATE UNIQUE INDEX email_challenge ON notification_link_tokens(lower(address)) WHERE channel='email';

CREATE TABLE notification_deliveries (
    inbox_id bigint REFERENCES inbox ON DELETE CASCADE,
    channel text NOT NULL,
    verified_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    attempts integer NOT NULL DEFAULT 0,
    next_at timestamptz NOT NULL DEFAULT now(),
    last_error text,
    sent_at timestamptz,
    PRIMARY KEY (inbox_id,channel)
);
CREATE INDEX due_notifications ON notification_deliveries(channel,next_at) WHERE status='pending';

-- +goose Down
DROP TABLE notification_deliveries, notification_link_tokens, notification_preferences, notification_channels;
