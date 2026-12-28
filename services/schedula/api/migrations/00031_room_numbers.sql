-- +goose Up
ALTER TABLE rooms ADD COLUMN room_number text NOT NULL DEFAULT '';
UPDATE room_directory_cursor SET revision = 0 WHERE singleton;

-- +goose Down
ALTER TABLE rooms DROP COLUMN room_number;
