BEGIN;
SELECT pg_advisory_xact_lock(731445253);

WITH reassigned AS (
    UPDATE workload_items SET instructor_id = :'replacement', revision = revision + 1
    WHERE id = ANY (:'workloads'::text[]) AND instructor_id = :'instructor'
    RETURNING id
)
UPDATE events e SET instructor_id = :'replacement', revision = revision + 1, updated_at = now()
FROM workload_placements p JOIN reassigned w ON w.id = p.workload_id
WHERE e.id = p.event_id AND e.instructor_id = :'instructor';

CREATE TEMP TABLE sunday_consultations ON COMMIT DROP AS
SELECT e.id
FROM events e JOIN workload_placements p ON p.event_id = e.id
WHERE p.workload_id = :'sunday_workload' AND extract(isodow FROM e.date) = 7;

DELETE FROM changes WHERE event_id IN (SELECT id FROM sunday_consultations);
DELETE FROM workload_charges WHERE event_id IN (SELECT id FROM sunday_consultations);
DELETE FROM workload_placements WHERE event_id IN (SELECT id FROM sunday_consultations);
DELETE FROM events WHERE id IN (SELECT id FROM sunday_consultations);
DELETE FROM workload_items w
WHERE w.id = :'sunday_workload'
    AND NOT EXISTS (SELECT FROM workload_placements p WHERE p.workload_id = w.id)
    AND NOT EXISTS (SELECT FROM workload_charges c WHERE c.workload_id = w.id);

COMMIT;
