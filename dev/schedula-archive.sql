BEGIN;
SELECT pg_advisory_xact_lock(731445253);

DO $$
DECLARE
    archive_id CONSTANT text := 'demo-schedula-archive';
BEGIN
    IF NOT EXISTS (SELECT FROM terms WHERE id = archive_id AND date_from = DATE '2026-11-23' AND date_to = DATE '2026-11-29') THEN
        RETURN;
    END IF;
    IF EXISTS (SELECT FROM terms WHERE date_from <= DATE '2026-10-31' AND date_to >= DATE '2026-10-26')
        OR EXISTS (SELECT FROM holidays WHERE date BETWEEN DATE '2026-10-26' AND DATE '2026-10-31')
        OR EXISTS (SELECT FROM academic_periods WHERE term_id = archive_id)
        OR (SELECT count(*) FROM workload_items WHERE term_id = archive_id) <> 2
        OR (SELECT count(*) FROM events WHERE term_id = archive_id) <> 2
        OR EXISTS (
            SELECT FROM events WHERE term_id = archive_id
            AND (revision <> 2 OR status <> 2 OR date NOT IN (DATE '2026-11-23', DATE '2026-11-25'))
        )
        OR EXISTS (
            SELECT FROM workload_items WHERE term_id = archive_id
            AND (revision <> 1 OR date_from <> DATE '2026-11-23' OR date_to <> DATE '2026-11-29')
        )
    THEN
        RAISE EXCEPTION 'Старый демо-архив изменён или новая неделя занята';
    END IF;

    UPDATE terms SET date_from = date_from - 28, date_to = date_to - 29 WHERE id = archive_id;
    UPDATE workload_items SET date_from = date_from - 28, date_to = date_to - 29, revision = revision + 1
    WHERE term_id = archive_id;
    UPDATE events SET date = date - 28, revision = revision + 1, updated_at = now()
    WHERE term_id = archive_id;
END
$$;
COMMIT;
