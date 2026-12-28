-- +goose Up
CREATE TABLE task_workflows (
    task_id BIGINT PRIMARY KEY
        CONSTRAINT fk_task_workflows_task REFERENCES tasks (id) ON DELETE CASCADE,
    workflow_version BIGINT NOT NULL,
    stage_code VARCHAR(64) NOT NULL,
    stages JSONB NOT NULL
);

-- +goose Down
DROP TABLE task_workflows;
