-- +goose Up
ALTER TABLE inbox ADD COLUMN archive_at timestamptz;

-- Older Schedula messages stored the day and formatted slots only. For a
-- cancellation use the original slot, for a move the destination slot.
WITH legacy AS (
    SELECT id, period::date AS day,
           CASE WHEN body LIKE '%Занятие отменено%' THEN split_part(body,' → ',1)
                ELSE split_part(body,' → ',-1) END AS slot
    FROM inbox
    WHERE source='schedula' AND pg_input_is_valid(period,'date') AND period ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
), deadlines AS (
    SELECT id, CASE WHEN pg_input_is_valid(last_day,'date') THEN last_day::date ELSE day END AS day,
           substring(slot FROM '[0-9]{2}:[0-9]{2}–([0-2][0-9]:[0-5][0-9])') AS ends
    FROM (SELECT *, substring(slot FROM 'цикл до ([0-9]{4}-[0-9]{2}-[0-9]{2})') AS last_day FROM legacy) dated
)
UPDATE inbox SET archive_at=(day + CASE WHEN ends < '24:00' THEN ends::time ELSE time '24:00' END)
    AT TIME ZONE 'Asia/Vladivostok'
FROM deadlines WHERE inbox.id=deadlines.id;

CREATE INDEX inbox_deadlines ON inbox(recipient,archive_at) WHERE archive_at IS NOT NULL;

-- +goose Down
DROP INDEX inbox_deadlines;
ALTER TABLE inbox DROP COLUMN archive_at;
