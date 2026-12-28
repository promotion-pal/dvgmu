-- +goose Up
UPDATE changes AS c
SET status = 3,
    reviewer_id = 'schedula',
    decided_at = now(),
    decision = 'Заявка закрыта, потому что занятие изменилось'
FROM events AS e
WHERE c.status = 1 AND c.event_id = e.id AND e.deleted_at IS NULL AND e.status = 2
    AND (c.event_revision < e.revision OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(c.cycle_events) AS proposed
        JOIN events AS day ON day.id = proposed->>'ID'
        WHERE day.revision >= (proposed->>'Revision')::integer
    ));

-- +goose Down
SELECT 1;
