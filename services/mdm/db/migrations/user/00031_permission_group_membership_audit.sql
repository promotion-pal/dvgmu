-- +goose Up
CREATE TABLE permission_group_membership_events (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    permission_group_id BIGINT NOT NULL,
    actor_user_id BIGINT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('added', 'already_member', 'removed', 'restored')),
    source TEXT NOT NULL,
    source_request_id BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX permission_group_membership_events_request_idx
    ON permission_group_membership_events (source, source_request_id, user_id, permission_group_id, action)
    WHERE source_request_id IS NOT NULL;

CREATE INDEX permission_group_membership_events_user_idx
    ON permission_group_membership_events (user_id, created_at DESC, id DESC);

-- +goose Down
DROP TABLE permission_group_membership_events;
