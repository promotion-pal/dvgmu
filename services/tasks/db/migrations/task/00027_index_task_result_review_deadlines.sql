-- +goose Up
CREATE INDEX task_result_reviews_due_idx ON task_result_reviews (due_at, task_id);

-- +goose Down
DROP INDEX task_result_reviews_due_idx;
