-- +goose Up
CREATE UNIQUE INDEX inbox_open_preview ON inbox_outbox(target) WHERE target = 'preview' AND attempts = 0;

CREATE TABLE inbox_previews (
    event_key text NOT NULL REFERENCES inbox_outbox(event_key) ON DELETE CASCADE,
    event_id text NOT NULL,
    group_name text NOT NULL,
    date date,
    start_minute integer,
    duration_minutes integer,
    subject_id text,
    type integer,
    audiences jsonb,
    PRIMARY KEY (event_id, group_name)
);
CREATE INDEX inbox_previews_batch ON inbox_previews(event_key);

-- Keep the first state of each selection until the worker claims the batch.
-- A later edit supersedes that selection even if the old job is waiting for retry.
-- +goose StatementBegin
CREATE FUNCTION queue_schedule_preview(lesson events, selected_group text, was_visible boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    batch text;
BEGIN
    SELECT event_key INTO batch FROM inbox_outbox WHERE target = 'preview' AND attempts = 0 FOR UPDATE;
    IF NOT FOUND THEN
        batch := 'preview:' || pg_current_xact_id()::text;
        INSERT INTO inbox_outbox(event_key, target, occurred_at, retry_at)
        VALUES (batch, 'preview', now(), now());
    END IF;

    DELETE FROM inbox_previews
    WHERE event_id = lesson.id AND group_name = selected_group AND event_key <> batch;
    INSERT INTO inbox_previews(event_key, event_id, group_name, date, start_minute, duration_minutes, subject_id, type, audiences)
    VALUES (batch, lesson.id, selected_group, CASE WHEN was_visible THEN lesson.date END,
            lesson.start_minute, lesson.duration_minutes, lesson.subject_id, lesson.type,
            (SELECT jsonb_agg(a) FROM jsonb_array_elements(lesson.audiences) a WHERE a->>'Group' = selected_group))
    ON CONFLICT DO NOTHING;
END $$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION schedule_preview_selection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    selection unassigned_visibility;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.revision = OLD.revision THEN
        RETURN NULL;
    END IF;
    selection := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    PERFORM queue_schedule_preview(e, selection.group_name, TG_OP = 'DELETE')
    FROM events e WHERE e.id = selection.event_id AND e.revision = selection.revision AND e.status = 1 AND e.deleted_at IS NULL;
    RETURN NULL;
END $$;
-- +goose StatementEnd

CREATE TRIGGER preview_selection AFTER INSERT OR UPDATE OR DELETE ON unassigned_visibility
    FOR EACH ROW EXECUTE FUNCTION schedule_preview_selection();

-- A revision change or removal hides the old preview even when its selection row remains.
-- +goose StatementBegin
CREATE FUNCTION schedule_preview_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM queue_schedule_preview(OLD, v.group_name, true) FROM unassigned_visibility v
    WHERE v.event_id = OLD.id AND v.revision = OLD.revision
      AND NOT EXISTS (SELECT 1 FROM holidays WHERE date = OLD.date);
    RETURN NULL;
END $$;
-- +goose StatementEnd

-- Publication has its own batch. Do not also notify the same students of a removal.
CREATE TRIGGER schedule_visibility AFTER UPDATE OF revision, status, deleted_at ON events FOR EACH ROW
    WHEN (OLD.status = 1 AND OLD.deleted_at IS NULL AND NEW.status <> 2
          AND (OLD.revision <> NEW.revision OR NEW.status <> 1 OR NEW.deleted_at IS NOT NULL))
    EXECUTE FUNCTION schedule_preview_revision();

-- +goose StatementBegin
CREATE FUNCTION schedule_preview_holiday() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM queue_schedule_preview(e, v.group_name, TG_OP = 'INSERT')
    FROM events e JOIN unassigned_visibility v ON v.event_id = e.id AND v.revision = e.revision
    WHERE e.date = COALESCE(NEW.date, OLD.date) AND e.status = 1 AND e.deleted_at IS NULL;
    RETURN NULL;
END $$;
-- +goose StatementEnd

CREATE TRIGGER preview_holiday AFTER INSERT OR DELETE ON holidays
    FOR EACH ROW EXECUTE FUNCTION schedule_preview_holiday();

-- +goose Down
DROP TRIGGER preview_holiday ON holidays;
DROP FUNCTION schedule_preview_holiday();
DROP TRIGGER schedule_visibility ON events;
DROP FUNCTION schedule_preview_revision();
DROP TRIGGER preview_selection ON unassigned_visibility;
DROP FUNCTION schedule_preview_selection();
DROP FUNCTION queue_schedule_preview(events, text, boolean);
DROP TABLE inbox_previews;
DROP INDEX inbox_open_preview;
DELETE FROM inbox_outbox WHERE target = 'preview';
