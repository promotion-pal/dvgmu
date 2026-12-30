-- +goose Up
CREATE TABLE inbox_outbox (
  event_key text PRIMARY KEY,
  target text NOT NULL,
  occurred_at timestamptz NOT NULL,
  retry_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX inbox_outbox_due ON inbox_outbox(retry_at,event_key);

-- Move the current corrections shown by the former local bell.
INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT 'revision:'||d.exchange_seq,d.exchange_seq::text,e.recorded,now()
 FROM current_documents d JOIN exchange e ON e.seq=d.exchange_seq
 WHERE d.active AND d.corrected;

-- +goose StatementBegin
CREATE FUNCTION queue_payslip_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 VALUES ('revision:'||NEW.exchange_seq,NEW.exchange_seq::text,now(),now());
 RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER payslip_alert AFTER INSERT ON revisions FOR EACH ROW
 WHEN (NEW.active AND NEW.corrected) EXECUTE FUNCTION queue_payslip_alert();
