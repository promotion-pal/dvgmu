ALTER TABLE certificate_tasks ADD COLUMN pickup_pending boolean NOT NULL DEFAULT false;
CREATE INDEX certificate_pickup_pending ON certificate_tasks(retry_at) WHERE pickup_pending;
