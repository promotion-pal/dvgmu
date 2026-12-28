-- +goose Up
-- Do not grant the legacy portal queue access to every direction.
ALTER TABLE directions ADD COLUMN review_queue_code varchar(64)
    CONSTRAINT fk_directions_review_queue REFERENCES queues(code) ON DELETE RESTRICT;

-- +goose Down
ALTER TABLE directions DROP COLUMN review_queue_code;
