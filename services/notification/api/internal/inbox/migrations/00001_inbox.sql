-- +goose Up
CREATE TABLE inbox (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recipient uuid NOT NULL,
    source text NOT NULL,
    event_key text NOT NULL,
    kind integer NOT NULL,
    body text NOT NULL,
    target_id text NOT NULL,
    period text NOT NULL DEFAULT '',
    occurred_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    UNIQUE (recipient, source, event_key)
);
CREATE INDEX inbox_feed ON inbox (recipient, id DESC);
CREATE INDEX inbox_unread ON inbox (recipient, id DESC) WHERE read_at IS NULL;

-- +goose Down
DROP TABLE inbox;
