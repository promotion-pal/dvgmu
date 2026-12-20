-- +goose Up
ALTER TABLE halls ADD COLUMN room_id text, ADD COLUMN class_room text;
CREATE UNIQUE INDEX halls_room_id ON halls(room_id) WHERE room_id <> '';
CREATE UNIQUE INDEX halls_class_room ON halls(lower(trim(class_room))) WHERE class_room <> '';
ALTER TABLE hall_bookings ADD COLUMN equipment jsonb;

-- +goose Down
ALTER TABLE hall_bookings DROP COLUMN equipment;
ALTER TABLE halls DROP COLUMN class_room, DROP COLUMN room_id;
