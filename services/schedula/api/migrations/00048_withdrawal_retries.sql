-- +goose Up
ALTER TABLE inbox_outbox ADD COLUMN replay_departures boolean NOT NULL DEFAULT false;

-- A claimed change may already have reached some recipients. Keep its departures
-- on the original key, even if the publisher's response was lost. Updating the
-- outbox row serializes this choice with a concurrent claim.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION capture_pending_withdrawal_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    WITH routed AS (
        UPDATE inbox_outbox o SET replay_departures = o.attempts > 0
        FROM changes c
        WHERE o.event_key = 'change:' || c.id
          AND c.event_id = NEW.event_id AND c.status = 2 AND c.before->>'Status' = '2'
        RETURNING c.id, o.replay_departures
    )
    SELECT ARRAY(SELECT id FROM routed WHERE NOT replay_departures) INTO NEW.pending_changes;
    RETURN NEW;
END $$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION capture_pending_withdrawal_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.pending_changes := ARRAY(
        SELECT c.id
        FROM changes c JOIN inbox_outbox o ON o.event_key = 'change:' || c.id
        WHERE c.event_id = NEW.event_id AND c.status = 2 AND c.before->>'Status' = '2'
    );
    RETURN NEW;
END $$;
-- +goose StatementEnd

ALTER TABLE inbox_outbox DROP COLUMN replay_departures;
