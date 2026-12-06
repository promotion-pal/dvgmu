-- +goose Up
ALTER TABLE services ADD COLUMN sla_completion_minutes INTEGER NOT NULL DEFAULT 0
    CONSTRAINT services_sla_completion_minutes_check CHECK (sla_completion_minutes >= 0);
ALTER TABLE tasks ADD COLUMN sla_due_at TIMESTAMPTZ, ADD COLUMN result_submitted_at TIMESTAMPTZ;

-- +goose Down
ALTER TABLE tasks DROP COLUMN result_submitted_at, DROP COLUMN sla_due_at;
ALTER TABLE services DROP COLUMN sla_completion_minutes;
