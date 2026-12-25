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
CREATE FUNCTION queue_schedule_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR OLD.status<>2 THEN
  INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
  VALUES ('change:'||NEW.id,NEW.id,NEW.decided_at,now()) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER schedule_alert AFTER INSERT OR UPDATE OF status ON changes FOR EACH ROW
 WHEN (NEW.status=2 AND NEW.decided_at IS NOT NULL) EXECUTE FUNCTION queue_schedule_alert();

-- +goose Down
DROP TRIGGER schedule_alert ON changes;
DROP FUNCTION queue_schedule_alert();
DROP TABLE inbox_outbox;
