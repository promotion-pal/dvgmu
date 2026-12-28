-- +goose Up
CREATE TABLE service_clarification_transitions (
    service_id BIGINT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    from_status_id BIGINT NOT NULL REFERENCES statuses (id),
    waiting_status_id BIGINT NOT NULL REFERENCES statuses (id),
    CHECK (from_status_id <> waiting_status_id)
);

CREATE TABLE task_clarifications (
    id BIGSERIAL PRIMARY KEY,
    task_id BIGINT NOT NULL REFERENCES tasks (id),
    from_status_id BIGINT NOT NULL REFERENCES statuses (id),
    waiting_status_id BIGINT NOT NULL REFERENCES statuses (id),
    question TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL,
    answer TEXT,
    answered_by TEXT,
    answered_at TIMESTAMPTZ,
    CHECK ((answer IS NULL AND answered_by IS NULL AND answered_at IS NULL)
        OR (answer IS NOT NULL AND answered_by IS NOT NULL AND answered_at IS NOT NULL))
);

CREATE INDEX task_clarifications_task_id_id_idx ON task_clarifications (task_id, id);
CREATE UNIQUE INDEX task_clarifications_pending_idx ON task_clarifications (task_id) WHERE answered_at IS NULL;

-- +goose Down
DROP TABLE task_clarifications;
DROP TABLE service_clarification_transitions;
