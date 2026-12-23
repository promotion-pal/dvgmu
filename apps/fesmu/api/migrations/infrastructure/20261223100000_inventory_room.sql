-- +goose Up
ALTER TABLE inventories ADD COLUMN room_id text;
CREATE INDEX inventories_room_id ON inventories (room_id);

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM inventories WHERE room_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot discard Facilities assignments';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP INDEX inventories_room_id;
ALTER TABLE inventories DROP COLUMN room_id;
