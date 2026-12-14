-- +goose Up
ALTER TABLE tasks ADD COLUMN result TEXT, ADD COLUMN completed_at TIMESTAMPTZ;

CREATE TABLE service_complete_transitions (
    service_id BIGINT PRIMARY KEY,
    from_status_id BIGINT NOT NULL,
    to_status_id BIGINT NOT NULL,
    CONSTRAINT fk_service_complete_transitions_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE,
    CONSTRAINT fk_service_complete_transitions_from_status FOREIGN KEY (from_status_id) REFERENCES statuses (id) ON DELETE RESTRICT,
    CONSTRAINT fk_service_complete_transitions_to_status FOREIGN KEY (to_status_id) REFERENCES statuses (id) ON DELETE RESTRICT,
    CONSTRAINT service_complete_transitions_distinct_statuses CHECK (from_status_id <> to_status_id)
);

-- +goose Down
DROP TABLE service_complete_transitions;
ALTER TABLE tasks DROP COLUMN result, DROP COLUMN completed_at;
