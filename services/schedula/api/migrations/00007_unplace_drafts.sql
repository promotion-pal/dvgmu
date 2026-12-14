-- +goose Up
ALTER TABLE events ADD COLUMN deleted_at timestamptz;

-- +goose Down
-- Older versions count every draft. Refuse a rollback that would restore released slots.
ALTER TABLE events ADD CONSTRAINT events_no_removed_drafts CHECK (deleted_at IS NULL);
ALTER TABLE events DROP COLUMN deleted_at;
