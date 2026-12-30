\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH analytics(code, permission) AS (
    VALUES (1,'university_summary'), (2,'unit_summary'), (3,'unit_detail')
), rights(actor, permission, scope, source, expires) AS (
    SELECT g.actor, a.permission, g.unit, 'direct', NULL::timestamptz
    FROM payroll_analytics_grants g JOIN analytics a ON a.code=g.permission
    WHERE :'scope'='analytics'
    UNION ALL
    SELECT actor, permission, unit, 'direct', NULL
    FROM grants WHERE permission=:'scope'
    UNION ALL
    SELECT m.actor, r.permission, r.unit,
        CASE WHEN g.individual THEN 'exception:' ELSE 'group:' END || g.id, g.expires_at
    FROM protected_access_groups g
    JOIN protected_access_members m ON m.group_id=g.id
    JOIN protected_access_rights r ON r.group_id=g.id
    WHERE g.scope=:'scope' AND (g.expires_at IS NULL OR g.expires_at>now())
    UNION ALL
    SELECT actor, 'manager', NULL, 'system', NULL
    FROM payroll_access_managers WHERE :'scope'='analytics'
    UNION ALL
    SELECT actor, 'manager', NULL, 'system', NULL
    FROM protected_access_managers WHERE scope=:'scope'
    UNION ALL
    SELECT actor, 'reviewer', NULL, 'system', NULL
    FROM protected_access_reviewers WHERE scope=:'scope'
), effective(actor, permission, scope) AS (
    SELECT g.actor, a.permission, g.unit
    FROM effective_payroll_analytics_grants g JOIN analytics a ON a.code=g.permission
    WHERE :'scope'='analytics'
    UNION
    SELECT actor, permission, unit FROM effective_grants WHERE permission=:'scope'
), assigned AS (
    SELECT actor,permission,scope FROM rights WHERE permission NOT IN ('manager','reviewer')
)
SELECT json_build_object('service','salaria/' || :'scope','db',current_database(),'at',now(),'grants',
    coalesce(json_agg(json_build_array(actor,permission,scope,source,
        to_char(expires,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))), '[]'::json))
FROM rights
HAVING :'scope' IN ('analytics','monitor','audit','payslip_question')
   AND NOT EXISTS ((TABLE effective EXCEPT TABLE assigned) UNION ALL (TABLE assigned EXCEPT TABLE effective));
COMMIT;
