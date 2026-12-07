-- +goose Up
CREATE TABLE room_types (
    code text PRIMARY KEY,
    name text NOT NULL
);

INSERT INTO room_types (code, name) VALUES
    ('classroom', 'Аудитория'),
    ('laboratory', 'Лаборатория'),
    ('office', 'Кабинет'),
    ('restroom', 'Санузел'),
    ('technical', 'Техническое помещение');

-- +goose Down
DROP TABLE room_types;
