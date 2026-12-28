-- +goose Up
CREATE TABLE dormitory_access_requests (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    group_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approving', 'approved', 'rejected', 'failed')),
    decision_comment TEXT NOT NULL DEFAULT '',
    reviewer_user_id BIGINT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX dormitory_access_requests_one_open_per_group_idx
    ON dormitory_access_requests (user_id, group_id)
    WHERE status IN ('pending', 'approving', 'failed');

CREATE INDEX dormitory_access_requests_status_requested_idx
    ON dormitory_access_requests (status, requested_at DESC, id DESC);

CREATE TABLE dormitory_access_request_events (
    id BIGSERIAL PRIMARY KEY,
    request_id BIGINT NOT NULL REFERENCES dormitory_access_requests(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL,
    action TEXT NOT NULL
        CHECK (action IN ('request_submitted', 'approval_started', 'approved', 'rejected', 'grant_failed')),
    comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX dormitory_access_request_events_request_idx
    ON dormitory_access_request_events (request_id, created_at, id);

-- +goose Down
DROP TABLE dormitory_access_request_events;
DROP TABLE dormitory_access_requests;
