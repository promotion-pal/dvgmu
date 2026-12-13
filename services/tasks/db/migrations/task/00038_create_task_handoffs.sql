-- +goose Up
CREATE TABLE service_handoffs (
    service_id BIGINT NOT NULL CONSTRAINT fk_service_handoffs_service REFERENCES services (id) ON DELETE CASCADE,
    position BIGINT NOT NULL CONSTRAINT service_handoffs_position_check CHECK (position > 0),
    queue_code VARCHAR(64) NOT NULL CONSTRAINT fk_service_handoffs_queue REFERENCES queues (code) ON DELETE RESTRICT,
    PRIMARY KEY (service_id, position)
);

CREATE TABLE task_handoffs (
    task_id BIGINT NOT NULL CONSTRAINT fk_task_handoffs_task REFERENCES tasks (id) ON DELETE CASCADE,
    position BIGINT NOT NULL CONSTRAINT task_handoffs_position_check CHECK (position > 0),
    queue_code VARCHAR(64) NOT NULL CONSTRAINT fk_task_handoffs_queue REFERENCES queues (code) ON DELETE RESTRICT,
    initial_status_id BIGINT NOT NULL CONSTRAINT fk_task_handoffs_initial_status REFERENCES statuses (id) ON DELETE RESTRICT,
    advanced_at TIMESTAMPTZ,
    previous_assignee UUID,
    stage_result TEXT,
    PRIMARY KEY (task_id, position)
);

-- +goose Down
DROP TABLE task_handoffs;
DROP TABLE service_handoffs;
