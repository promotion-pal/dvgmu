-- +goose Up
ALTER TABLE changes
    ALTER COLUMN event_id DROP NOT NULL,
    DROP CONSTRAINT changes_type_check,
    ADD CONSTRAINT changes_type_check CHECK (type BETWEEN 1 AND 6),
    ADD CONSTRAINT changes_event_id_check CHECK (
        (type <> 6 AND event_id IS NOT NULL) OR (type = 6 AND (event_id IS NOT NULL) = (status = 2))
    );

-- +goose Down
ALTER TABLE changes
    DROP CONSTRAINT changes_event_id_check,
    ALTER COLUMN event_id SET NOT NULL,
    DROP CONSTRAINT changes_type_check,
    ADD CONSTRAINT changes_type_check CHECK (type BETWEEN 1 AND 5);
