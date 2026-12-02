-- +goose Up
CREATE TABLE room_versions (
    revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_id text NOT NULL,
    details jsonb NOT NULL,
    archived boolean NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX room_versions_latest ON room_versions (room_id, revision DESC);

CREATE VIEW current_rooms AS
SELECT DISTINCT ON (room_id) * FROM room_versions ORDER BY room_id, revision DESC;

-- +goose Down
DROP VIEW current_rooms;
DROP TABLE room_versions;
