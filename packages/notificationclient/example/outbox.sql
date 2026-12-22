-- Запуск через psql в тестовой базе. Оба объекта живут только до конца соединения.
CREATE TEMP TABLE meetings (
    id bigint PRIMARY KEY,
    revision integer NOT NULL,
    starts_at time NOT NULL,
    participant uuid NOT NULL
);
INSERT INTO meetings VALUES (42, 1, '12:00', '00000000-0000-4000-8000-000000000001');

CREATE TEMP TABLE notification_outbox (
    event_id text PRIMARY KEY,
    payload jsonb NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    retry_at timestamptz NOT NULL DEFAULT now()
);

-- Изменение и запись события выполняются одним запросом в БД источника.
PREPARE reschedule(bigint, integer, time) AS
WITH changed AS (
    UPDATE meetings SET starts_at = $3, revision = revision + 1
    WHERE id = $1 AND revision = $2
    RETURNING 'meeting:' || id || ':rescheduled:' || revision AS event_id, starts_at, participant
)
INSERT INTO notification_outbox(event_id, payload)
SELECT event_id, jsonb_build_object(
    'event_id', event_id,
    'recipients', jsonb_build_array(participant),
    'content', jsonb_build_object(
        'category', 'meetings', 'title', 'Перенос встречи',
        'body', 'По новому расписанию встреча начнётся в ' || to_char(starts_at, 'HH24:MI') || '.'
    )
)
FROM changed;

BEGIN;
EXECUTE reschedule(42, 1, '13:00');
ROLLBACK;
DO $$
BEGIN
    IF EXISTS (SELECT FROM notification_outbox) OR (SELECT revision FROM meetings) <> 1 THEN
        RAISE EXCEPTION 'изменение или событие пережило откат';
    END IF;
END $$;

EXECUTE reschedule(42, 1, '14:00');
EXECUTE reschedule(42, 1, '14:00');
DO $$
BEGIN
    IF (SELECT count(*) FROM notification_outbox) <> 1 OR (SELECT revision FROM meetings) <> 2 THEN
        RAISE EXCEPTION 'повтор операции привёл к потере или дублированию события';
    END IF;
END $$;

-- Короткая аренда без удержания транзакции на время сетевого вызова.
WITH job AS (
    SELECT event_id FROM notification_outbox
    WHERE retry_at <= now() AND attempts < 10
    ORDER BY retry_at, event_id LIMIT 1 FOR UPDATE SKIP LOCKED
)
UPDATE notification_outbox AS o
SET attempts = attempts + 1, retry_at = now() + interval '1 minute'
FROM job WHERE o.event_id = job.event_id
RETURNING payload;
