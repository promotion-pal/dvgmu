-- +goose Up
CREATE TABLE hall_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    version bigint NOT NULL,
    rules jsonb NOT NULL
);
INSERT INTO hall_settings VALUES (1, 0, '{"defaults":{}}');
ALTER TABLE hall_bookings ADD COLUMN review_due_at timestamptz;
-- +goose Down
ALTER TABLE hall_bookings DROP COLUMN review_due_at;
DROP TABLE hall_settings;
