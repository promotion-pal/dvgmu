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
CREATE FUNCTION cancel_certificate_alerts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM inbox_outbox WHERE event_key IN ('ready:'||NEW.id,'reminder:'||NEW.id);
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER cancel_certificate_alerts AFTER UPDATE OF status ON certificate_orders
 FOR EACH ROW WHEN (OLD.status=3 AND NEW.status<>3) EXECUTE FUNCTION cancel_certificate_alerts();

-- +goose Down
DROP TRIGGER cancel_certificate_alerts ON certificate_orders;
DROP FUNCTION cancel_certificate_alerts();
DROP TABLE inbox_outbox;
