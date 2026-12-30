-- +goose Up
INSERT INTO room_types (code, name) VALUES
    ('lecture', 'Лекционный зал'),
    ('conference', 'Конференц-зал')
ON CONFLICT (code) DO NOTHING;

-- +goose Down
-- Preserve directory entries referenced by versioned rooms.
SELECT 1;
