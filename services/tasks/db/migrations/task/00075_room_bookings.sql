-- +goose Up
-- Snapshot the successful terminal status so edits cannot change existing reservations.
CREATE TABLE task_room_bookings (
    task_id bigint PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    room_id text NOT NULL,
    booking_day date NOT NULL,
    start_minute int NOT NULL,
    end_minute int NOT NULL,
    confirmed boolean NOT NULL DEFAULT true,
    CHECK (start_minute >= 0 AND start_minute < end_minute AND end_minute <= 1440)
);
CREATE INDEX task_room_day ON task_room_bookings(room_id,booking_day);

-- +goose Down
DROP TABLE task_room_bookings;
