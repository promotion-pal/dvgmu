\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM task_group_grants g LEFT JOIN task_group_sync s USING(group_id)
        WHERE (g.expires_at IS NULL OR g.expires_at>now())
          AND (s.valid_until IS NULL OR s.valid_until<=now())
    ) THEN RAISE EXCEPTION 'Дождитесь успешной синхронизации групп Tasks с MDM'; END IF;
END $$;

WITH rights(actor, permission, scope, source, expires) AS (
    SELECT user_uuid, role, scope, 'direct', expires_at
    FROM task_individual_grants WHERE expires_at IS NULL OR expires_at>now()
    UNION ALL
    SELECT m.user_uuid, g.role, g.scope, 'group:' || g.group_id, g.expires_at
    FROM task_group_grants g JOIN task_group_members m USING(group_id)
    WHERE m.valid_until>now() AND (g.expires_at IS NULL OR g.expires_at>now())
    UNION ALL
    SELECT user_uuid, 'queue_assign', queue_code, 'legacy', NULL FROM queue_assign_access
)
SELECT json_build_object('service','tasks','db',current_database(),'at',now(),'grants',
    coalesce(json_agg(json_build_array(actor,permission,scope,source,
        to_char(expires,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))), '[]'::json))
FROM rights;
COMMIT;
