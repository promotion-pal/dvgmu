-- +goose Up
ALTER TABLE changes ADD COLUMN requesting_department_id integer NOT NULL DEFAULT 0;
CREATE INDEX changes_requesting_department_idx ON changes (requesting_department_id, submitted_at DESC, id DESC)
    WHERE requesting_department_id <> 0;

-- +goose Down
ALTER TABLE changes DROP COLUMN requesting_department_id;
