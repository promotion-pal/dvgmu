-- +goose Up
CREATE INDEX inbox_certificate_orders ON inbox(recipient,target_id,kind) WHERE source='certificates';

UPDATE notification_deliveries d SET status='cancelled',last_error=NULL
FROM inbox i JOIN inbox refused USING(recipient,source,target_id)
WHERE d.inbox_id=i.id AND d.status='pending'
  AND i.source='certificates' AND i.kind IN (1,2) AND refused.kind=14;

-- +goose Down
DROP INDEX inbox_certificate_orders;
