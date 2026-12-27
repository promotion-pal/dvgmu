-- +goose Up
ALTER TABLE inbox_withdrawals ADD COLUMN pending_changes text[];

-- The worker can finish a superseded job before it picks up this withdrawal.
-- Record the still-pending changes while the last published revision is withdrawn.
-- +goose StatementBegin
CREATE FUNCTION capture_pending_withdrawal_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.pending_changes := ARRAY(
        SELECT c.id
        FROM changes c JOIN inbox_outbox o ON o.event_key = 'change:' || c.id
        WHERE c.event_id = NEW.event_id AND c.status = 2 AND c.before->>'Status' = '2'
    );
    RETURN NEW;
END $$;
-- +goose StatementEnd

CREATE TRIGGER withdrawal_changes BEFORE INSERT ON inbox_withdrawals FOR EACH ROW
    EXECUTE FUNCTION capture_pending_withdrawal_changes();

-- +goose Down
DROP TRIGGER withdrawal_changes ON inbox_withdrawals;
DROP FUNCTION capture_pending_withdrawal_changes();
ALTER TABLE inbox_withdrawals DROP COLUMN pending_changes;
