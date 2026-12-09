-- +goose Up
ALTER TABLE services ADD COLUMN room_mode text NOT NULL DEFAULT 'none'
    CONSTRAINT services_room_mode_check CHECK (room_mode IN ('none', 'any', 'selected'));

UPDATE services
SET room_mode = 'selected'
WHERE EXISTS (SELECT 1 FROM service_rooms WHERE service_rooms.service_id = services.id);

-- +goose Down
ALTER TABLE services DROP COLUMN room_mode;
