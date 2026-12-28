-- +goose Up
CREATE INDEX task_result_reviews_reviewer_due_idx ON task_result_reviews (reviewer_uuid, due_at, task_id);

-- +goose Down
DROP INDEX task_result_reviews_reviewer_due_idx;
