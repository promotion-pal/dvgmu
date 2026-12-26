-- +goose Up
CREATE TABLE unassigned_visibility (
    event_id text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    group_name text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    PRIMARY KEY (event_id, group_name)
);
CREATE INDEX unassigned_visibility_group_idx ON unassigned_visibility (group_name, event_id);

-- +goose Down
DROP TABLE unassigned_visibility;
