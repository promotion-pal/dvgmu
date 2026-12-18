BEGIN;
INSERT INTO sites (id, name, address, floors)
VALUES ('test-campus', 'Учебный корпус № 1', 'ул. Учебная, 1', '[1, 2]')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, revision = sites.revision + 1
WHERE sites.name = 'Учебный корпус';

INSERT INTO room_versions (room_id, details, archived)
SELECT 'test-' || number, jsonb_strip_nulls(jsonb_build_object(
    'id', 'test-' || number, 'name', name, 'typeCode', kind,
    'siteId', 'test-campus', 'floor', number / 100, 'roomNumber', number::text,
    'ownership', 'ROOM_OWNERSHIP_UNIVERSITY',
    'purpose', CASE WHEN seats IS NULL THEN 'ROOM_PURPOSE_NON_TEACHING' ELSE 'ROOM_PURPOSE_TEACHING' END,
    'capacity', seats, 'equipment', equipment,
    'departments', CASE WHEN chair IS NOT NULL THEN jsonb_build_object('ids', ARRAY[chair]) END
)), false
FROM (VALUES
    (101, 'Лекционный зал 101', 'classroom', 120, ARRAY['Проектор'], NULL),
    (102, 'Анатомия 102', 'classroom', 24, ARRAY['Микроскопы'], 35),
    (103, 'Анатомия 103', 'classroom', 24, ARRAY['Микроскопы'], 35),
    (104, 'Лекционный зал 104', 'classroom', 180, ARRAY['Проектор'], 35),
    (201, 'Лаборатория химии 201', 'laboratory', 20, ARRAY['Проектор', 'Микроскопы'], 42),
    (203, 'Лаборатория химии 203', 'laboratory', 20, ARRAY['Проектор', 'Микроскопы'], 42),
    (202, 'Отдел расписания 202', 'office', NULL, ARRAY['Компьютеры'], NULL)
) AS rooms(number, name, kind, seats, equipment, chair)
WHERE NOT EXISTS (SELECT FROM current_rooms WHERE room_id = 'test-' || number);

WITH classrooms AS (
    SELECT chair, n, 'test-d' || chair || '-' || CASE WHEN n = 0 THEN 'hall' ELSE n::text END AS id,
        chair || '-' || lpad(n::text, 2, '0') AS number
    FROM unnest(ARRAY[17, 32, 35, 39, 40, 41, 42, 44, 45]) AS chair
    CROSS JOIN LATERAL generate_series(0, CASE chair WHEN 35 THEN 10 WHEN 41 THEN 6 ELSE 5 END) AS n
)
INSERT INTO room_versions (room_id, details, archived)
SELECT id, jsonb_build_object(
    'id', id, 'name', CASE WHEN n = 0 THEN 'Лекционный зал ' WHEN chair = 42 THEN 'Лаборатория химии ' ELSE 'Аудитория ' END || number,
    'typeCode', CASE WHEN chair = 42 AND n > 0 THEN 'laboratory' ELSE 'classroom' END,
    'siteId', 'test-campus', 'floor', CASE WHEN chair < 40 THEN 1 ELSE 2 END, 'roomNumber', number,
    'ownership', 'ROOM_OWNERSHIP_UNIVERSITY', 'purpose', 'ROOM_PURPOSE_TEACHING',
    'capacity', CASE WHEN n = 0 THEN 180 ELSE 24 END, 'equipment', ARRAY['Проектор'],
    'departments', jsonb_build_object('ids', ARRAY[chair])
), false
FROM classrooms
WHERE NOT EXISTS (SELECT FROM current_rooms WHERE room_id = classrooms.id);
COMMIT;
