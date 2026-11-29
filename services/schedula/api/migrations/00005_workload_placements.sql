-- +goose Up
CREATE TABLE workload_placements (
    event_id text PRIMARY KEY REFERENCES events(id),
    workload_id text NOT NULL REFERENCES workload_items(id),
    hours integer NOT NULL CHECK (hours > 0),
    request_id uuid NOT NULL UNIQUE,
    request_hash bytea NOT NULL
);
CREATE INDEX workload_placements_workload_idx ON workload_placements(workload_id);

-- +goose Down
DROP TABLE workload_placements;
