-- +goose Up
CREATE TABLE sites (
    id text PRIMARY KEY,
    name text NOT NULL,
    address text NOT NULL,
    meeting_point text NOT NULL DEFAULT '',
    clinical boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 1
);

-- +goose Down
DROP TABLE sites;
