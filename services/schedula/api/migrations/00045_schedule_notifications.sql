-- +goose Up
CREATE TABLE inbox_publications (
    event_key text NOT NULL REFERENCES inbox_outbox(event_key) ON DELETE CASCADE,
    event_id text NOT NULL,
    revision integer NOT NULL,
    PRIMARY KEY (event_key, event_id)
);

-- A claim freezes the batch, including during retries.
CREATE UNIQUE INDEX inbox_open_publication ON inbox_outbox(target)
    WHERE target = 'publication' AND attempts = 0;

-- +goose StatementBegin
CREATE FUNCTION queue_schedule_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    batch text;
    published_at timestamptz := clock_timestamp();
BEGIN
    INSERT INTO inbox_outbox (event_key, target, occurred_at, retry_at)
    VALUES ('publish:' || NEW.id || ':' || NEW.revision, 'publication', published_at, published_at + interval '1 minute')
    ON CONFLICT (target) WHERE target = 'publication' AND attempts = 0
    DO UPDATE SET retry_at = least(inbox_outbox.occurred_at + interval '5 minutes', EXCLUDED.retry_at)
    RETURNING event_key INTO batch;

    INSERT INTO inbox_publications (event_key, event_id, revision)
    VALUES (batch, NEW.id, NEW.revision)
    ON CONFLICT (event_key, event_id) DO UPDATE SET revision = EXCLUDED.revision;
    RETURN NEW;
END $$;
-- +goose StatementEnd

CREATE TRIGGER schedule_publication AFTER UPDATE OF status ON events FOR EACH ROW
    WHEN (OLD.status = 1 AND NEW.status = 2) EXECUTE FUNCTION queue_schedule_publication();
-- Makeups are published on creation. Approved slots already have a change alert.
CREATE TRIGGER makeup_publication AFTER INSERT ON events FOR EACH ROW
    WHEN (NEW.status = 2 AND NEW.type = 8 AND NEW.subject_id IS NULL) EXECUTE FUNCTION queue_schedule_publication();

-- +goose StatementBegin
CREATE FUNCTION queue_schedule_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.status = OLD.status AND NEW.review_step = OLD.review_step THEN
            RETURN NEW;
        END IF;
        DELETE FROM inbox_outbox WHERE event_key = 'review:' || OLD.id || ':' || OLD.review_step;
    END IF;
    IF NEW.status = 1 THEN
        INSERT INTO inbox_outbox (event_key, target, occurred_at, retry_at)
        VALUES ('review:' || NEW.id || ':' || NEW.review_step, NEW.id,
                CASE WHEN TG_OP = 'INSERT' THEN NEW.submitted_at ELSE now() END, now())
        ON CONFLICT DO NOTHING;
    ELSIF NEW.status = 3 AND NEW.decided_at IS NOT NULL THEN
        INSERT INTO inbox_outbox (event_key, target, occurred_at, retry_at)
        VALUES ('change:' || NEW.id, NEW.id, NEW.decided_at, now()) ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END $$;
-- +goose StatementEnd

CREATE TRIGGER schedule_review AFTER INSERT OR UPDATE OF status, review_step ON changes FOR EACH ROW
    EXECUTE FUNCTION queue_schedule_review();

-- +goose Down
DROP TRIGGER schedule_review ON changes;
DROP FUNCTION queue_schedule_review();
DROP TRIGGER makeup_publication ON events;
DROP TRIGGER schedule_publication ON events;
DROP FUNCTION queue_schedule_publication();
DROP TABLE inbox_publications;
DROP INDEX inbox_open_publication;
DELETE FROM inbox_outbox WHERE target = 'publication' OR event_key LIKE 'review:%';
