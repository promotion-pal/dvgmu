-- +goose Up
ALTER TABLE task_group_grants
    DROP CONSTRAINT task_group_grants_role_check,
    ADD CONSTRAINT task_group_grants_role_check CHECK (role IN
        ('view','assigner','executor','registrar','priority_editor','deadline_editor')),
    ADD COLUMN reason text NOT NULL DEFAULT '',
    ADD COLUMN granted_by uuid,
    ADD COLUMN granted_at timestamptz;
ALTER TABLE queue_view_access
    ADD COLUMN reason text NOT NULL DEFAULT '',
    ADD COLUMN granted_by uuid,
    ADD COLUMN granted_at timestamptz,
    ADD COLUMN expires_at timestamptz;
ALTER TABLE direction_access
    ADD COLUMN reason text NOT NULL DEFAULT '',
    ADD COLUMN granted_by uuid,
    ADD COLUMN granted_at timestamptz,
    ADD COLUMN expires_at timestamptz;

CREATE OR REPLACE VIEW effective_direction_access AS
SELECT direction_id,role,user_uuid FROM direction_access WHERE expires_at IS NULL OR expires_at > now() UNION
SELECT CASE WHEN role <> 'view' THEN scope::bigint END,role,user_uuid FROM active_group_access WHERE role <> 'view';
CREATE OR REPLACE VIEW effective_queue_view_access AS
SELECT queue_code,user_uuid FROM queue_view_access WHERE expires_at IS NULL OR expires_at > now() UNION
SELECT scope,user_uuid FROM active_group_access WHERE role='view';

CREATE VIEW task_individual_grants AS
SELECT direction_id::text AS scope,role,user_uuid,reason,granted_by,granted_at,expires_at FROM direction_access
UNION ALL
SELECT queue_code,'view',user_uuid,reason,granted_by,granted_at,expires_at FROM queue_view_access;

CREATE VIEW task_access_sources AS
SELECT scope,role,user_uuid,NULL::bigint AS group_id FROM task_individual_grants
WHERE expires_at IS NULL OR expires_at > now()
UNION ALL
SELECT g.scope,g.role,m.user_uuid,g.group_id FROM task_group_grants g JOIN task_group_members m USING(group_id)
WHERE m.valid_until > now() AND (g.expires_at IS NULL OR g.expires_at > now());

-- +goose Down
-- Не превращать временные исключения в бессрочные при откате.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM task_individual_grants WHERE expires_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Перед откатом отзовите временные индивидуальные права';
    END IF;
END $$;
-- +goose StatementEnd
DROP VIEW task_access_sources, task_individual_grants;
CREATE OR REPLACE VIEW effective_direction_access AS
SELECT direction_id,role,user_uuid FROM direction_access UNION
SELECT CASE WHEN role <> 'view' THEN scope::bigint END,role,user_uuid FROM active_group_access WHERE role <> 'view';
CREATE OR REPLACE VIEW effective_queue_view_access AS
SELECT queue_code,user_uuid FROM queue_view_access UNION
SELECT scope,user_uuid FROM active_group_access WHERE role='view';
ALTER TABLE task_group_grants
    DROP CONSTRAINT task_group_grants_role_check,
    ADD CONSTRAINT task_group_grants_role_check CHECK (role IN ('view','assigner','executor')),
    DROP COLUMN reason, DROP COLUMN granted_by, DROP COLUMN granted_at;
ALTER TABLE queue_view_access DROP COLUMN reason, DROP COLUMN granted_by, DROP COLUMN granted_at, DROP COLUMN expires_at;
ALTER TABLE direction_access DROP COLUMN reason, DROP COLUMN granted_by, DROP COLUMN granted_at, DROP COLUMN expires_at;
