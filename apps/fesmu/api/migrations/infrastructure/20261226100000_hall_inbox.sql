-- +goose Up
CREATE TABLE hall_inbox_outbox (
  event_key text PRIMARY KEY,
  target text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  retry_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX hall_inbox_due ON hall_inbox_outbox(retry_at,event_key);

-- +goose StatementBegin
CREATE FUNCTION queue_hall_booking_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' AND NEW.status<>'PENDING' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
 INSERT INTO hall_inbox_outbox(event_key,target) VALUES (NEW.status||':'||NEW.id,NEW.id::text)
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER hall_booking_alert AFTER INSERT OR UPDATE OF status ON hall_bookings
 FOR EACH ROW EXECUTE FUNCTION queue_hall_booking_alert();

-- +goose StatementBegin
CREATE FUNCTION queue_hall_conflict_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO hall_inbox_outbox(event_key,target) VALUES ('CONFLICT:'||NEW.id,NEW.booking_id::text);
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER hall_conflict_alert AFTER INSERT ON hall_schedule_conflicts
 FOR EACH ROW EXECUTE FUNCTION queue_hall_conflict_alert();

-- +goose Down
DROP TRIGGER hall_conflict_alert ON hall_schedule_conflicts;
DROP FUNCTION queue_hall_conflict_alert();
DROP TRIGGER hall_booking_alert ON hall_bookings;
DROP FUNCTION queue_hall_booking_alert();
DROP TABLE hall_inbox_outbox;
