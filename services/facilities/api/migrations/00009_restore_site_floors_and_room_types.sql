-- +goose Up
ALTER TABLE sites ADD COLUMN IF NOT EXISTS floors jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (NOT clinical OR floors = '[]'::jsonb);

INSERT INTO room_types (code, name) VALUES
    ('common_area', 'Общая зона'),
    ('warehouse', 'Склад')
ON CONFLICT (code) DO NOTHING;

WITH assigned AS (
    SELECT details->>'siteId' AS site_id, (details->>'floor')::integer AS floor
    FROM current_rooms
    WHERE details->>'ownership' = 'ROOM_OWNERSHIP_UNIVERSITY' AND details->>'floor' IS NOT NULL
), directories AS (
    SELECT site_id, jsonb_agg(DISTINCT floor ORDER BY floor) AS floors
    FROM (
        SELECT site_id, floor FROM assigned
        UNION ALL
        SELECT sites.id, n.value::integer
        FROM sites CROSS JOIN LATERAL jsonb_array_elements_text(sites.floors) AS n(value)
    ) AS numbers
    GROUP BY site_id
)
UPDATE sites SET floors = directories.floors, revision = revision + 1
FROM directories
WHERE sites.id = directories.site_id AND NOT sites.clinical AND sites.floors IS DISTINCT FROM directories.floors;

UPDATE site_catalog_revision SET revision = revision + 1 WHERE singleton;

-- +goose Down
SELECT 1;
