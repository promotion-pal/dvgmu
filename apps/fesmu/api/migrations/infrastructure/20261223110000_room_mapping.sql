-- +goose Up
ALTER TABLE inventories ADD COLUMN room_mapping_issue text;
CREATE TABLE room_links (
    legacy_id bigint PRIMARY KEY,
    room_id text NOT NULL CONSTRAINT uni_room_links_room_id UNIQUE,
    source jsonb NOT NULL
);

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM room_links) OR EXISTS (SELECT FROM inventories WHERE room_mapping_issue IS NOT NULL) THEN
        RAISE EXCEPTION 'Restore the room mapping manifest before reversing this migration';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TABLE room_links;
ALTER TABLE inventories DROP COLUMN room_mapping_issue;
