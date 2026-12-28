-- +goose Up
ALTER TABLE events ADD COLUMN other_instructors jsonb, ADD COLUMN shared_resources jsonb;
CREATE INDEX events_other_instructors_idx ON events USING gin(other_instructors);
CREATE TABLE event_rooms (
    event_id text NOT NULL REFERENCES events(id),
    room_id text NOT NULL REFERENCES rooms(id),
    seats integer NOT NULL CHECK (seats > 0),
    PRIMARY KEY (event_id, room_id)
);
CREATE INDEX event_rooms_room_idx ON event_rooms(room_id,event_id);

-- +goose Down
DROP TABLE event_rooms;
ALTER TABLE events DROP COLUMN shared_resources, DROP COLUMN other_instructors;
