-- +goose Up
ALTER TABLE events
    ALTER COLUMN subject_id DROP NOT NULL,
    DROP CONSTRAINT events_audiences_check,
    ADD CONSTRAINT events_audiences_check CHECK (
        jsonb_typeof(audiences) = 'array' AND (
            (subject_id IS NOT NULL AND jsonb_array_length(audiences) > 0) OR
            (subject_id IS NULL AND type = 8 AND department_id > 0 AND instructor_id <> ''
                AND status IN (2, 3) AND jsonb_array_length(audiences) = 0)
        )
    );

-- +goose Down
ALTER TABLE events
    ALTER COLUMN subject_id SET NOT NULL,
    DROP CONSTRAINT events_audiences_check,
    ADD CONSTRAINT events_audiences_check CHECK (jsonb_typeof(audiences) = 'array' AND jsonb_array_length(audiences) > 0);
