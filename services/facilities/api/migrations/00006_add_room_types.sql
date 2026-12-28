-- +goose Up
INSERT INTO room_types (code, name) VALUES
    ('common_area', 'Общая зона'),
    ('warehouse', 'Склад');

-- +goose Down
DELETE FROM room_types WHERE code IN ('common_area', 'warehouse');
