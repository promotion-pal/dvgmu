-- +goose Up
CREATE TABLE campaigns (
    id bigserial PRIMARY KEY,
    author_uuid text NOT NULL,
    version integer NOT NULL DEFAULT 1,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
    content bytea NOT NULL,
    audience bytea NOT NULL,
    correction_of bigint REFERENCES campaigns(id),
    preview_token text NOT NULL DEFAULT '',
    planned integer NOT NULL DEFAULT 0,
    processed integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    scheduled_at timestamptz,
    finished_at timestamptz,
    retry_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    last_error text NOT NULL DEFAULT ''
);
CREATE INDEX campaigns_by_author ON campaigns (author_uuid, id DESC);
CREATE INDEX campaigns_due ON campaigns (retry_at, id) WHERE status IN ('scheduled', 'sending');

CREATE TABLE campaign_recipients (
    campaign_id bigint NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    recipient_uuid text NOT NULL,
    full_name text NOT NULL,
    PRIMARY KEY (campaign_id, recipient_uuid)
);

-- +goose Down
DROP TABLE campaign_recipients;
DROP TABLE campaigns;
