-- +goose Up
CREATE INDEX task_events_actor_task_idx ON task_events(actor_id, task_id, created_at DESC)
    WHERE actor_id IS NOT NULL AND NOT internal;
CREATE INDEX tasks_dispatch_idx ON tasks(queue_id, direction_id, sla_due_at, created_at)
    WHERE completed_at IS NULL AND assignee_uuid IS NULL;
CREATE INDEX tasks_applicant_updated_idx ON tasks(author_id, updated_at DESC, uuid DESC);

-- +goose Down
DROP INDEX tasks_applicant_updated_idx;
DROP INDEX tasks_dispatch_idx;
DROP INDEX task_events_actor_task_idx;
