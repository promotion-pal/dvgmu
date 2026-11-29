-- +goose Up
ALTER TABLE workload_placements
    DROP CONSTRAINT workload_placements_request_id_key,
    ADD COLUMN ordinal integer NOT NULL DEFAULT 0 CHECK (ordinal >= 0),
    ADD UNIQUE (request_id, ordinal);

-- +goose Down
-- Keep the first event addressable by the original single-event confirmation.
UPDATE workload_placements SET request_id = gen_random_uuid() WHERE ordinal > 0;
ALTER TABLE workload_placements DROP COLUMN ordinal, ADD UNIQUE (request_id);
