-- +goose Up
ALTER TABLE certificate_tasks ADD COLUMN ready_pending boolean NOT NULL DEFAULT false,
    ADD COLUMN pickup_actor uuid;
CREATE INDEX certificate_ready_pending ON certificate_tasks(retry_at) WHERE ready_pending;
UPDATE certificate_tasks c SET ready_pending=true, retry_at=now()
FROM certificate_orders o WHERE o.id=c.order_id AND o.delivery_method='paper'
    AND o.status=3 AND o.ready_at IS NOT NULL;

-- +goose Down
ALTER TABLE certificate_tasks DROP COLUMN ready_pending, DROP COLUMN pickup_actor;
