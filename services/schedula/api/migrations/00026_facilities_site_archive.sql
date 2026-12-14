-- +goose Up
ALTER TABLE sites ADD COLUMN archived boolean NOT NULL DEFAULT false;
UPDATE room_directory_cursor SET site_catalog_revision = 0 WHERE singleton;

-- +goose Down
ALTER TABLE sites DROP COLUMN archived;
