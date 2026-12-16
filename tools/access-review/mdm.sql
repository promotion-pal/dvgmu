\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH rights(actor, permission, scope, source, expires) AS (
    SELECT u.uuid, p.permission, 'portal', 'direct', p.expires_at
    FROM users u JOIN user_permissions p ON p.user_id=u.id
    WHERE p.expires_at IS NULL OR p.expires_at>now()
    UNION ALL
    SELECT u.uuid, p.permission, 'portal', 'group:' || m.group_id, NULL
    FROM users u JOIN user_permission_group_users m ON m.user_id=u.id
    JOIN user_permission_group_permissions p USING(group_id)
    UNION ALL
    SELECT u.uuid, 'role:' || r.role, 'portal', 'system', NULL
    FROM users u JOIN user_roles r ON r.user_id=u.id
    UNION ALL
    SELECT uuid, 'status:' || status, 'portal', 'system', NULL FROM users
)
SELECT json_build_object('service','mdm','db',current_database(),'at',now(),'grants',
    coalesce(json_agg(json_build_array(actor,permission,scope,source,
        to_char(expires,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))), '[]'::json))
FROM rights;
COMMIT;
