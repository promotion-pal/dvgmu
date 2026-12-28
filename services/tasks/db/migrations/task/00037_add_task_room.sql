-- +goose Up
ALTER TABLE tasks
    ADD COLUMN room_id varchar(128) NOT NULL DEFAULT '',
    ADD COLUMN room_name text NOT NULL DEFAULT '',
    ADD COLUMN room_location text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE tasks DROP COLUMN room_location, DROP COLUMN room_name, DROP COLUMN room_id;
