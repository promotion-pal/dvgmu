-- +goose Up
ALTER TABLE sites
    ADD COLUMN directory_revision bigint NOT NULL DEFAULT 0,
    ADD COLUMN directory_pending boolean NOT NULL DEFAULT true;
ALTER TABLE room_directory_cursor ADD COLUMN legacy_imported boolean NOT NULL DEFAULT false;
UPDATE room_directory_cursor SET revision = 0;

-- +goose Down
ALTER TABLE room_directory_cursor DROP COLUMN legacy_imported;
ALTER TABLE sites DROP COLUMN directory_pending, DROP COLUMN directory_revision;
