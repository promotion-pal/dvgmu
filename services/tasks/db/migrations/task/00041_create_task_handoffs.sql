-- +goose Up
-- Version 38 created handoffs on digital-deans-office and auto priority on
-- tasks-backend. Bring both histories to the same schema without losing data.
ALTER TABLE services ADD COLUMN IF NOT EXISTS auto_priority_rules jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS service_handoffs (
    service_id BIGINT NOT NULL CONSTRAINT fk_service_handoffs_service REFERENCES services (id) ON DELETE CASCADE,
    position BIGINT NOT NULL CONSTRAINT service_handoffs_position_check CHECK (position > 0),
    queue_code VARCHAR(64) NOT NULL CONSTRAINT fk_service_handoffs_queue REFERENCES queues (code) ON DELETE RESTRICT,
    PRIMARY KEY (service_id, position)
);

CREATE TABLE IF NOT EXISTS task_handoffs (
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
