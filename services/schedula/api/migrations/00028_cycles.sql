-- +goose Up
ALTER TABLE events DROP CONSTRAINT events_type_check,
    ADD CONSTRAINT events_type_check CHECK (type BETWEEN 1 AND 12);

CREATE TABLE cycles (
    id text PRIMARY KEY,
    workload_id text NOT NULL REFERENCES workload_items(id),
    revision integer NOT NULL CHECK (revision > 0),
    schedule jsonb NOT NULL,
    resources jsonb NOT NULL,
    confirmed boolean NOT NULL DEFAULT false,
    deleted_at timestamptz
);
CREATE TABLE cycle_workloads (
    workload_id text PRIMARY KEY REFERENCES workload_items(id),
    cycle_id text NOT NULL REFERENCES cycles(id)
);
CREATE INDEX cycle_workloads_cycle_idx ON cycle_workloads(cycle_id);

ALTER TABLE events ADD COLUMN cycle_id text REFERENCES cycles(id);
CREATE INDEX events_cycle_idx ON events(cycle_id) WHERE cycle_id IS NOT NULL AND deleted_at IS NULL;
ALTER TABLE workload_placements ALTER COLUMN request_id SET DEFAULT gen_random_uuid();

ALTER TABLE changes ADD COLUMN cycle_events jsonb NOT NULL DEFAULT '[]';
CREATE INDEX changes_pending_cycle_idx ON changes ((before->>'CycleID')) WHERE status = 1 AND before ? 'CycleID';

-- +goose Down
DROP INDEX changes_pending_cycle_idx;
ALTER TABLE changes DROP COLUMN cycle_events;
DROP INDEX events_cycle_idx;
ALTER TABLE workload_placements ALTER COLUMN request_id DROP DEFAULT;
ALTER TABLE events DROP COLUMN cycle_id;
DROP TABLE cycle_workloads;
DROP TABLE cycles;
ALTER TABLE events DROP CONSTRAINT events_type_check,
    ADD CONSTRAINT events_type_check CHECK (type BETWEEN 1 AND 11);
