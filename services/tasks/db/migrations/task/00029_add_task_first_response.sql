-- +goose Up
ALTER TABLE tasks ADD COLUMN first_response_at TIMESTAMPTZ;

UPDATE tasks
SET first_response_at = responses.first_response_at
FROM (
    SELECT task_id, MIN(created_at) AS first_response_at
    FROM task_events
    WHERE kind IN ('started', 'clarification_requested', 'result_submitted', 'completed')
    GROUP BY task_id
) AS responses
WHERE tasks.id = responses.task_id;

-- +goose Down
ALTER TABLE tasks DROP COLUMN first_response_at;
