-- +goose Up
CREATE TABLE service_result_review_settings (
    service_id BIGINT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    waiting_status_id BIGINT NOT NULL REFERENCES statuses (id),
    review_timeout_minutes INTEGER NOT NULL CHECK (review_timeout_minutes > 0),
    reviewer_uuid UUID
);

CREATE TABLE task_result_reviews (
    task_id BIGINT PRIMARY KEY REFERENCES tasks (id),
    from_status_id BIGINT NOT NULL REFERENCES statuses (id),
    waiting_status_id BIGINT NOT NULL REFERENCES statuses (id),
    final_status_id BIGINT NOT NULL REFERENCES statuses (id),
    reviewer_uuid UUID NOT NULL,
    due_at TIMESTAMPTZ NOT NULL
);

-- +goose Down
DROP TABLE task_result_reviews;
DROP TABLE service_result_review_settings;
