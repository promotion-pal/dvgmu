-- +goose Up
CREATE FUNCTION hall_class_key(text) RETURNS text
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS
    'SELECT lower(translate(btrim($1), ''АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'', ''абвгдеёжзийклмнопрстуфхцчшщъыьэюя''))';

CREATE UNIQUE INDEX halls_class_room_key ON halls(hall_class_key(class_room)) WHERE class_room <> '';
DROP INDEX halls_class_room;

-- +goose Down
CREATE UNIQUE INDEX halls_class_room ON halls(lower(trim(class_room))) WHERE class_room <> '';
DROP INDEX halls_class_room_key;
DROP FUNCTION hall_class_key(text);
