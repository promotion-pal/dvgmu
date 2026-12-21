-- +goose Up
ALTER TABLE hall_bookings
    ADD COLUMN cancelled_at timestamptz,
    ADD COLUMN cancellation_reason text,
    ADD COLUMN cancelled_by text,
    ADD COLUMN status_before_cancel varchar(16);

-- +goose Down
ALTER TABLE hall_bookings
    DROP COLUMN status_before_cancel,
    DROP COLUMN cancellation_reason,
    DROP COLUMN cancelled_by,
    DROP COLUMN cancelled_at;
