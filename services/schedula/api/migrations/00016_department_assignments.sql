-- +goose Up
ALTER TABLE events ADD COLUMN department_id integer NOT NULL DEFAULT 0,
    ADD COLUMN recurrence integer NOT NULL DEFAULT 0;
CREATE INDEX events_department_drafts_idx ON events(term_id, department_id) WHERE department_id <> 0 AND status = 1 AND deleted_at IS NULL;
ALTER TABLE workload_items DROP CONSTRAINT workload_items_instructor_id_check,
    ADD COLUMN department_id integer NOT NULL DEFAULT 0,
    ADD CONSTRAINT workload_owner CHECK (department_id > 0 OR btrim(instructor_id) <> '');
CREATE TABLE department_rooms (
    department_id integer NOT NULL,
    room_id text NOT NULL REFERENCES rooms(id),
    PRIMARY KEY (department_id, room_id)
);

-- +goose Down
ALTER TABLE workload_items DROP CONSTRAINT workload_owner,
    ADD CONSTRAINT workload_items_instructor_id_check CHECK (btrim(instructor_id) <> ''),
    DROP COLUMN department_id;
DROP TABLE department_rooms;
ALTER TABLE events DROP COLUMN department_id, DROP COLUMN recurrence;
