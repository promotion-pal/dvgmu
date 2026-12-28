-- +goose Up
CREATE TABLE room_equipment (
    name text PRIMARY KEY CHECK (btrim(name) <> '')
);

INSERT INTO room_equipment (name) VALUES
    ('Компьютеры'), ('Микроскопы'), ('Проектор'), ('Симуляторы');

INSERT INTO room_equipment (name)
SELECT DISTINCT equipment.name
FROM current_rooms CROSS JOIN LATERAL jsonb_array_elements_text(details->'equipment') AS equipment(name)
WHERE btrim(equipment.name) <> ''
ON CONFLICT DO NOTHING;

-- +goose Down
DROP TABLE room_equipment;
