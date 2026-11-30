-- +goose Up
CREATE TABLE workload_charges (
    event_id text NOT NULL REFERENCES workload_placements(event_id),
    workload_id text NOT NULL REFERENCES workload_items(id),
    PRIMARY KEY (event_id, workload_id)
);
CREATE INDEX workload_charges_workload_idx ON workload_charges(workload_id, event_id);
INSERT INTO workload_charges (event_id, workload_id)
SELECT event_id, workload_id FROM workload_placements;

-- +goose Down
-- The previous schema can represent only a single workload per event.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM workload_charges GROUP BY event_id HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'cannot downgrade while shared lecture placements exist';
    END IF;
END $$;
-- +goose StatementEnd
DROP TABLE workload_charges;
