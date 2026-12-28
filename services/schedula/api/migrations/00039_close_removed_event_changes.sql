-- +goose Up
UPDATE changes AS c
SET status = 3,
    reviewer_id = 'schedula',
    decided_at = now(),
    decision = CASE WHEN e.status = 3 THEN 'Заявка закрыта. Занятие отменено'
                    ELSE 'Заявка закрыта. Занятие снято с размещения' END
FROM events AS e
WHERE c.status = 1 AND c.type <> 6 AND c.event_id = e.id
    AND (e.status = 3 OR e.deleted_at IS NOT NULL);

-- +goose Down
SELECT 1;
