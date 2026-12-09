-- +goose Up
CREATE TABLE service_rooms (
    service_id bigint NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    room_id varchar(128) NOT NULL,
    room_name text NOT NULL,
    PRIMARY KEY (service_id, room_id)
);

-- +goose Down
DROP TABLE service_rooms;
