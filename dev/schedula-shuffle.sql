BEGIN;
SELECT pg_advisory_xact_lock(731445253);

CREATE TEMP TABLE demo_rescheduled ON COMMIT DROP AS
WITH candidates AS (
    SELECT e.id, e.date, e.start_minute, e.audiences->0->>'Course' AS course
    FROM events e
    JOIN workload_placements p ON p.event_id = e.id
    JOIN jsonb_each_text(:'request_starts'::jsonb) requests(id, start_minute)
        ON p.request_id = requests.id::uuid AND e.start_minute = requests.start_minute::integer
    WHERE e.status = 2 AND e.revision IN (2, 3) AND e.deleted_at IS NULL
        AND NOT EXISTS (SELECT FROM changes c WHERE c.event_id = e.id)
), slots AS (
    SELECT days.date, days.course, start_minute,
        510 + 120 * (row_number() OVER (
            PARTITION BY days.date, days.course ORDER BY md5(concat_ws('/', days.date, days.course, start_minute))
        ) - 1) AS original_start
    FROM (SELECT DISTINCT date, course FROM candidates) days
    CROSS JOIN generate_series(510, 990, 120) AS starts(start_minute)
)
SELECT c.id, s.start_minute
FROM candidates c
JOIN slots s ON s.date = c.date AND s.course = c.course AND s.original_start = c.start_minute
WHERE s.start_minute <> c.start_minute;

UPDATE events e
SET start_minute = r.start_minute, revision = revision + 1, updated_at = now()
FROM demo_rescheduled r
WHERE e.id = r.id;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM demo_rescheduled r
        JOIN events e ON e.id = r.id
        JOIN events other ON other.date = e.date AND other.id <> e.id
            AND other.status IN (1, 2) AND other.deleted_at IS NULL
            AND e.start_minute < other.start_minute + other.duration_minutes
            AND other.start_minute < e.start_minute + e.duration_minutes
        WHERE e.room_id = other.room_id OR e.instructor_id = other.instructor_id
        OR other.other_instructors ? e.instructor_id
        OR EXISTS (SELECT FROM event_rooms WHERE event_id = other.id AND room_id = e.room_id)
        OR EXISTS (
            SELECT FROM jsonb_array_elements(e.audiences) a, jsonb_array_elements(other.audiences) b
            WHERE a->>'Group' = b->>'Group'
                AND (a->>'Subgroup' = b->>'Subgroup' OR a->>'Subgroup' = '' OR b->>'Subgroup' = '')
        )
    ) OR EXISTS (
        SELECT FROM demo_rescheduled r JOIN events e ON e.id = r.id
        JOIN bookings b ON b.date = e.date AND b.room_id = e.room_id AND NOT b.cancelled
            AND e.start_minute < b.start_minute + b.duration_minutes
            AND b.start_minute < e.start_minute + e.duration_minutes
    ) OR EXISTS (
        SELECT FROM demo_rescheduled r JOIN events e ON e.id = r.id JOIN rooms a ON a.id = e.room_id
        WHERE e.start_minute < a.opens_at OR e.start_minute + e.duration_minutes > a.closes_at
            OR EXISTS (SELECT FROM holidays h WHERE h.date = e.date)
    ) THEN
        RAISE EXCEPTION 'Разные времена демопар пересекаются с существующим расписанием или бронью';
    END IF;
END
$$;
COMMIT;
