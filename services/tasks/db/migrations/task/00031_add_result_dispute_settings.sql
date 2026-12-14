-- +goose Up
CREATE TABLE service_result_dispute_settings (
    service_id BIGINT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    return_status_id BIGINT NOT NULL REFERENCES statuses (id),
    dispute_timeout_minutes INTEGER NOT NULL CHECK (dispute_timeout_minutes > 0)
);

ALTER TABLE tasks
    ADD COLUMN dispute_due_at TIMESTAMPTZ,
    ADD COLUMN dispute_return_status_id BIGINT,
    ADD CONSTRAINT fk_tasks_dispute_return_status FOREIGN KEY (dispute_return_status_id) REFERENCES statuses (id),
    ADD CONSTRAINT tasks_dispute_window_check CHECK ((dispute_due_at IS NULL) = (dispute_return_status_id IS NULL));

-- +goose Down
ALTER TABLE tasks DROP COLUMN dispute_return_status_id, DROP COLUMN dispute_due_at;
DROP TABLE service_result_dispute_settings;
