-- +goose Up
CREATE TABLE notification_preferences (
    recipient_uuid text NOT NULL,
    category text NOT NULL,
    email_enabled boolean NOT NULL DEFAULT false,
    PRIMARY KEY (recipient_uuid, category)
);

CREATE TABLE notifications (
    id bigserial PRIMARY KEY,
    recipient_uuid text NOT NULL,
    source text NOT NULL,
    event_id text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    important boolean NOT NULL DEFAULT false,
    require_ack boolean NOT NULL DEFAULT false,
    action_label text NOT NULL DEFAULT '',
    action_path text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz,
    due_at timestamptz,
    resolved_at timestamptz,
    read_at timestamptz,
    acknowledged_at timestamptz,
    email_status text NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('pending', 'skipped', 'sent', 'failed')),
    email_attempts integer NOT NULL DEFAULT 0,
    email_retry_at timestamptz NOT NULL DEFAULT now(),
    email_error text NOT NULL DEFAULT '',
    UNIQUE (source, event_id, recipient_uuid),
    CHECK (important OR NOT require_ack),
    CHECK (require_ack OR acknowledged_at IS NULL)
);
CREATE INDEX notifications_inbox ON notifications (recipient_uuid, id DESC);
CREATE INDEX notifications_unread ON notifications (recipient_uuid, id DESC) WHERE read_at IS NULL;
CREATE INDEX notifications_pending_ack ON notifications (recipient_uuid, id DESC)
    WHERE require_ack AND acknowledged_at IS NULL AND resolved_at IS NULL;
CREATE INDEX notifications_email_due ON notifications (email_retry_at, id) WHERE email_status = 'pending';

-- +goose Down
DROP TABLE notifications;
DROP TABLE notification_preferences;
