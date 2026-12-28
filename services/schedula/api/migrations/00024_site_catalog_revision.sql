-- +goose Up
ALTER TABLE room_directory_cursor ADD COLUMN site_catalog_revision bigint NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE room_directory_cursor DROP COLUMN site_catalog_revision;
