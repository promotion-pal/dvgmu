-- +goose Up
CREATE TABLE service_workflows (
    service_id BIGINT PRIMARY KEY
        CONSTRAINT fk_service_workflows_service REFERENCES services (id) ON DELETE CASCADE,
    version BIGINT NOT NULL CONSTRAINT service_workflows_version_check CHECK (version > 0),
    stages JSONB NOT NULL
);

-- +goose Down
DROP TABLE service_workflows;
