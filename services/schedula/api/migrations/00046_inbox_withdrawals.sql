-- +goose Up
CREATE TABLE inbox_withdrawals (
    event_key text NOT NULL REFERENCES inbox_outbox(event_key) ON DELETE CASCADE,
    event_id text NOT NULL,
    date date NOT NULL,
    start_minute integer NOT NULL,
    duration_minutes integer NOT NULL,
    instructor_id text NOT NULL,
    other_instructors jsonb,
    audiences jsonb NOT NULL,
    PRIMARY KEY (event_key, event_id)
);

-- +goose StatementBegin
CREATE FUNCTION queue_schedule_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    batch text := 'withdraw:' || pg_current_xact_id()::text;
BEGIN
    INSERT INTO inbox_outbox(event_key, target, occurred_at, retry_at)
    VALUES (batch, 'withdrawal', now(), now()) ON CONFLICT DO NOTHING;

    INSERT INTO inbox_withdrawals(event_key, event_id, date, start_minute, duration_minutes,
                                  instructor_id, other_instructors, audiences)
    VALUES (batch, OLD.id, OLD.date, OLD.start_minute, OLD.duration_minutes,
            OLD.instructor_id, OLD.other_instructors, OLD.audiences);
    RETURN NEW;
END $$;
-- +goose StatementEnd

CREATE TRIGGER schedule_withdrawal AFTER UPDATE OF status ON events FOR EACH ROW
    WHEN (OLD.status = 2 AND NEW.status = 1) EXECUTE FUNCTION queue_schedule_withdrawal();

-- +goose Down
DROP TRIGGER schedule_withdrawal ON events;
DROP FUNCTION queue_schedule_withdrawal();
DROP TABLE inbox_withdrawals;
DELETE FROM inbox_outbox WHERE target = 'withdrawal';
