BEGIN;

LOCK TABLE directions, queues IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
    certificates_direction_id bigint;
BEGIN
    IF current_database() <> 'tasks' THEN
        RAISE EXCEPTION 'Ожидалась локальная база Tasks с именем tasks, подключение к % отменено', current_database();
    END IF;

    SELECT id INTO certificates_direction_id
    FROM directions
    WHERE id = 1
      AND code = 'fesmu-certificates'
      AND name = 'Справки студентов'
      AND active;

    IF certificates_direction_id IS NULL THEN
        RAISE EXCEPTION 'Не найдено ожидаемое активное направление id=1 fesmu-certificates; сид отменён';
    END IF;

    IF (SELECT count(*) FROM directions WHERE code = 'fesmu-certificates') <> 1 THEN
        RAISE EXCEPTION 'Неожиданное число направлений fesmu-certificates; сид отменён';
    END IF;

    IF (SELECT count(*) FROM queues WHERE direction_id = certificates_direction_id AND active) <> 6
       OR EXISTS (
           SELECT 1
           FROM queues
           WHERE direction_id = certificates_direction_id
             AND active
             AND code NOT LIKE 'cert-%'
       ) THEN
        RAISE EXCEPTION 'Ожидались ровно 6 активных очередей cert-* в направлении справок; сид отменён';
    END IF;
END $$;

INSERT INTO direction_access (direction_id, role, user_uuid, reason, granted_at, expires_at)
SELECT 1, roles.role, '11111111-1111-1111-1111-111111111111'::uuid,
       'Локальный доступ dev к задачам справок', now(), NULL
FROM (VALUES ('assigner'), ('executor')) AS roles(role)
ON CONFLICT (direction_id, role, user_uuid) DO UPDATE
SET reason = EXCLUDED.reason,
    granted_by = NULL,
    granted_at = now(),
    expires_at = NULL;

INSERT INTO queue_view_access (queue_code, user_uuid, reason, granted_at, expires_at)
SELECT q.code, '11111111-1111-1111-1111-111111111111'::uuid,
       'Локальный доступ dev к очередям справок', now(), NULL
FROM queues q
WHERE q.direction_id = 1
  AND q.active
  AND q.code LIKE 'cert-%'
ON CONFLICT (queue_code, user_uuid) DO UPDATE
SET reason = EXCLUDED.reason,
    granted_by = NULL,
    granted_at = now(),
    expires_at = NULL;

COMMIT;
