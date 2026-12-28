-- +goose Up
ALTER TABLE changes ADD COLUMN series_dates jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE changes AS c SET series_dates = (
    SELECT COALESCE(jsonb_agg(d.date ORDER BY d.date), '[]'::jsonb)
    FROM (
        SELECT e.date FROM events AS e
        WHERE e.series_id = c."before"->>'SeriesID'
          AND e.department_id = c.requesting_department_id
          AND e.term_id = c."before"->>'TermID'
          AND e.subject_id = c."before"->>'SubjectID'
          AND e.deleted_at IS NULL AND e.status IN (1, 2)
        UNION
        SELECT (c."before"->>'Date')::date
    ) AS d
    WHERE d.date IS NOT NULL
)
WHERE c.requesting_department_id <> 0 AND c."before"->>'SeriesID' IS NOT NULL;

-- +goose Down
ALTER TABLE changes DROP COLUMN series_dates;
