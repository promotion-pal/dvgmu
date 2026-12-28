-- +goose Up
CREATE TABLE inbox_outbox (
  event_key text PRIMARY KEY,
  target text NOT NULL,
  occurred_at timestamptz NOT NULL,
  retry_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX inbox_outbox_due ON inbox_outbox(retry_at,event_key);

-- +goose StatementBegin
CREATE FUNCTION queue_task_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT 'task:'||NEW.id,NEW.id::text,NEW.created_at,now()
 FROM tasks t WHERE t.id=NEW.task_id AND NOT t.confidential
 AND NOT EXISTS (SELECT 1 FROM certificate_services c WHERE c.service_id=t.service_id);
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER task_alert AFTER INSERT ON task_events FOR EACH ROW
 WHEN (NOT NEW.internal AND NEW.kind IN ('assigned','reassigned','clarification_requested','completed','result_submitted'))
 EXECUTE FUNCTION queue_task_alert();

-- +goose Down
DROP TRIGGER task_alert ON task_events;
DROP FUNCTION queue_task_alert();
DROP TABLE inbox_outbox;
