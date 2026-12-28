-- +goose Up
CREATE TABLE task_group_grants (
    group_id bigint NOT NULL CHECK(group_id > 0),
    scope text NOT NULL,
    role text NOT NULL CHECK(role IN ('view','assigner','executor')),
    expires_at timestamptz,
    PRIMARY KEY(group_id,scope,role)
);
CREATE TABLE task_group_members (
    group_id bigint NOT NULL,
    user_uuid uuid NOT NULL,
    valid_until timestamptz NOT NULL,
    PRIMARY KEY(group_id,user_uuid)
);
CREATE VIEW active_group_access AS
SELECT g.scope,g.role,m.user_uuid FROM task_group_grants g JOIN task_group_members m USING(group_id)
WHERE m.valid_until > now() AND (g.expires_at IS NULL OR g.expires_at > now());
CREATE VIEW effective_direction_access AS
SELECT direction_id,role,user_uuid FROM direction_access UNION
SELECT CASE WHEN role <> 'view' THEN scope::bigint END,role,user_uuid FROM active_group_access WHERE role <> 'view';
CREATE VIEW effective_queue_view_access AS
SELECT queue_code,user_uuid FROM queue_view_access UNION
SELECT scope,user_uuid FROM active_group_access WHERE role='view';
-- +goose Down
DROP VIEW effective_queue_view_access, effective_direction_access;
DROP VIEW active_group_access;
DROP TABLE task_group_members, task_group_grants;
