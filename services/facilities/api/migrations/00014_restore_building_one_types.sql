-- +goose Up
-- The legacy importer and 00012/00013 assigned different numeric suffixes.
-- Match the two approved halls by building, floor and name instead.
LOCK TABLE sites, room_versions IN SHARE ROW EXCLUSIVE MODE;

WITH candidates AS (
    SELECT c.room_id, c.details, v.profile,
        CASE
            WHEN c.details->>'floor' = '2' AND c.details->>'roomNumber' = '238'
                AND c.details->>'name' = 'ауд. 238' THEN 'lecture'
            WHEN c.details->>'floor' = '4' AND c.details->>'name' = 'Актовый зал' THEN 'conference'
            WHEN c.details->>'name' = 'Приёмная ректора' THEN 'office'
            WHEN c.details->>'name' = 'Библиотека' THEN 'common_area'
            WHEN c.details->>'purpose' = 'ROOM_PURPOSE_TEACHING'
                AND c.details->>'name' LIKE 'ауд. %' THEN 'classroom'
        END AS code
    FROM room_current c
    JOIN room_versions v ON v.revision = c.revision
    JOIN sites s ON s.id = c.details->>'siteId'
    WHERE c.room_id ~ '^building-1-legacy-[0-9]+$'
      AND NOT c.archived AND NOT s.archived AND NOT s.clinical
      AND lower(regexp_replace(trim(s.name),'[[:space:]]+',' ','g'))
          ~ '^(учебный )?корпус *(№|no[.]?)? *1( *[(][^)]*[)])?$'
), changes AS (
    SELECT room_id, details, profile,
        details || jsonb_build_object('typeCode', code) ||
        CASE WHEN code IN ('lecture', 'conference') THEN
            jsonb_build_object('profile', COALESCE(profile, '{}'::jsonb) || '{"bookable":true}'::jsonb)
        ELSE '{}'::jsonb END AS updated
    FROM candidates
    JOIN room_types USING (code)
    WHERE COALESCE(details->>'typeCode', '') = ''
       OR candidates.code IN ('lecture', 'conference')
)
INSERT INTO room_versions (room_id, details, archived)
SELECT room_id, updated, false FROM changes
WHERE updated - 'profile' IS DISTINCT FROM details
   OR (updated ? 'profile' AND updated->'profile' IS DISTINCT FROM profile);

-- +goose Down
-- Keep subsequent changes and references to the new revisions.
SELECT 1;
