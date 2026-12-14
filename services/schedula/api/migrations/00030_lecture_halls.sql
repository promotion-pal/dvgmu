-- +goose Up
ALTER TABLE events ADD COLUMN lecture_hall_assigned boolean NOT NULL DEFAULT false
    CHECK (NOT lecture_hall_assigned OR (room_id IS NOT NULL AND department_id <> 0 AND start_minute IS NOT NULL));

-- +goose Down
ALTER TABLE events DROP COLUMN lecture_hall_assigned;
