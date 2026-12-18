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
    (201, 'Лаборатория химии 201', 'laboratory', 20, ARRAY['Проектор', 'Микроскопы'], 42),
    (202, 'Отдел расписания 202', 'office', NULL, ARRAY['Компьютеры'], NULL)
) AS rooms(number, name, kind, seats, equipment, chair)
WHERE NOT EXISTS (SELECT FROM current_rooms WHERE room_id = 'test-' || number);
COMMIT;
