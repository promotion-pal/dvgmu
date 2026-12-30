-- +goose Up
-- Serialize with catalog edits and keep archived rooms and sites archived.
LOCK TABLE sites, room_versions IN SHARE ROW EXCLUSIVE MODE;

-- Repair missing current rows from the latest revision.
INSERT INTO room_current(room_id,revision,details,archived,changed_at)
SELECT DISTINCT ON (v.room_id) v.room_id,v.revision,v.details,v.archived,v.changed_at
FROM room_versions v
WHERE NOT EXISTS (SELECT FROM room_current c WHERE c.room_id=v.room_id)
ORDER BY v.room_id,v.revision DESC
ON CONFLICT DO NOTHING;

-- +goose Down
-- Preserve subsequent edits and references.
SELECT 1;
