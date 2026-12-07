-- +goose Up
ALTER TABLE sites ADD COLUMN archived boolean NOT NULL DEFAULT false;

CREATE TABLE room_current (
    room_id text PRIMARY KEY,
    revision bigint NOT NULL,
    details jsonb NOT NULL,
    archived boolean NOT NULL,
    changed_at timestamptz NOT NULL
);

-- +goose StatementBegin
CREATE FUNCTION project_room_version() RETURNS trigger AS $$
BEGIN
    INSERT INTO room_current (room_id, revision, details, archived, changed_at)
    VALUES (NEW.room_id, NEW.revision, NEW.details, NEW.archived, NEW.changed_at)
    ON CONFLICT (room_id) DO UPDATE SET
        revision = EXCLUDED.revision,
        details = EXCLUDED.details,
        archived = EXCLUDED.archived,
        changed_at = EXCLUDED.changed_at
    WHERE room_current.revision < EXCLUDED.revision;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER room_version_inserted AFTER INSERT ON room_versions
    FOR EACH ROW EXECUTE FUNCTION project_room_version();

INSERT INTO room_current (room_id, revision, details, archived, changed_at)
SELECT room_id, revision, details, archived, changed_at FROM current_rooms;

CREATE INDEX room_current_archived ON room_current (archived, room_id);
CREATE INDEX room_current_type ON room_current (COALESCE(details->>'typeCode', ''), room_id);
CREATE INDEX room_current_site ON room_current (COALESCE(details->>'siteId', ''), room_id);
CREATE INDEX room_current_equipment ON room_current USING gin ((details->'equipment') jsonb_path_ops);

CREATE OR REPLACE VIEW current_rooms AS
SELECT revision, room_id, details, archived, changed_at FROM room_current;

-- +goose Down
CREATE OR REPLACE VIEW current_rooms AS
SELECT DISTINCT ON (room_id) * FROM room_versions ORDER BY room_id, revision DESC;

DROP TRIGGER room_version_inserted ON room_versions;
DROP FUNCTION project_room_version();
DROP TABLE room_current;
ALTER TABLE sites DROP COLUMN archived;
