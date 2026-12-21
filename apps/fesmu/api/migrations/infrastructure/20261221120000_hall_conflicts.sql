-- +goose Up
CREATE TABLE hall_schedule_conflicts (
    id bigserial PRIMARY KEY,
    booking_id bigint NOT NULL REFERENCES hall_bookings(id),
    event_id text NOT NULL,
    start_minute integer NOT NULL,
    end_minute integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    decision text CHECK (decision IN ('KEEP','CANCEL')),
    decided_by text,
    decided_at timestamptz,
    UNIQUE (booking_id,event_id,start_minute,end_minute)
);
-- +goose Down
DROP TABLE hall_schedule_conflicts;
