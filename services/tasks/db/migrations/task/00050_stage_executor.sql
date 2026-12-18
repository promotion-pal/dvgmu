-- +goose Up
-- The workflow snapshot fixes the stage rules. Membership and grants stay live.
-- +goose StatementBegin
CREATE FUNCTION task_stage_allows(task_key bigint, candidate uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((
   SELECT COALESCE((
     SELECT (NOT (stage ? 'executor_uuids' OR stage ? 'executor_group_ids'))
       OR COALESCE(stage->'executor_uuids' ? candidate::text, false)
       OR EXISTS (
         SELECT FROM task_access_sources a
         WHERE a.scope=t.direction_id::text AND a.role='executor' AND a.user_uuid=candidate
           AND a.group_id IS NOT NULL AND stage->'executor_group_ids' @> to_jsonb(a.group_id)
       )
     FROM jsonb_array_elements(w.stages) stage
     WHERE stage->>'code'=w.stage_code
   ),false)
   FROM task_workflows w JOIN tasks t ON t.id=w.task_id WHERE w.task_id=task_key
 ),true)
$$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION task_stage_allows(bigint,uuid);
