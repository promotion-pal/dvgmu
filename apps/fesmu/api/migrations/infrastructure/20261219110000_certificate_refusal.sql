-- +goose Up
ALTER TABLE certificate_tasks ADD COLUMN refusal_pending_at timestamptz;
CREATE INDEX certificate_refusal_pending ON certificate_tasks(retry_at) WHERE refusal_pending_at IS NOT NULL;

-- Previously refused orders did not record the time of refusal.
UPDATE certificate_tasks c
SET refusal_pending_at=now(), ready_pending=false, retry_at=now()
FROM certificate_orders o WHERE o.id=c.order_id AND o.status=4 AND o.cancel_reason<>'';

-- +goose Down
ALTER TABLE certificate_tasks DROP COLUMN refusal_pending_at;
