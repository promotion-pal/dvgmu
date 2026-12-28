-- +goose Up
INSERT INTO sites (id, name, address) VALUES ('schedula-remote', 'Дистанционное обучение', '');
INSERT INTO rooms (id, site_id, name, capacity, opens_at, closes_at)
VALUES ('schedula-remote', 'schedula-remote', 'Дистанционное обучение', 1, 0, 1440);

ALTER TABLE events DROP CONSTRAINT events_change_type_check,
    ADD CONSTRAINT events_change_type_check CHECK (change_type BETWEEN 0 AND 5);
ALTER TABLE changes DROP CONSTRAINT changes_type_check,
    ADD CONSTRAINT changes_type_check CHECK (type BETWEEN 1 AND 5);

-- +goose Down
ALTER TABLE changes DROP CONSTRAINT changes_type_check,
    ADD CONSTRAINT changes_type_check CHECK (type BETWEEN 1 AND 4);
ALTER TABLE events DROP CONSTRAINT events_change_type_check,
    ADD CONSTRAINT events_change_type_check CHECK (change_type BETWEEN 0 AND 4);

DELETE FROM rooms WHERE id = 'schedula-remote';
DELETE FROM sites WHERE id = 'schedula-remote';
