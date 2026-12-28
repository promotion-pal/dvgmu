-- +goose Up
-- Unused and shared queues require an explicit decision by an administrator.
ALTER TABLE queues ADD COLUMN direction_id bigint REFERENCES directions(id) ON DELETE RESTRICT;
CREATE INDEX queues_direction_idx ON queues(direction_id);
WITH usage AS (
 SELECT review_queue_code AS code,id AS owner FROM directions
 UNION ALL SELECT r->>'queue_id',s.direction_id FROM services s JOIN service_routes sr ON sr.service_id=s.id CROSS JOIN LATERAL jsonb_array_elements(sr.rules) r
 UNION ALL SELECT st->>'queue_code',s.direction_id FROM services s JOIN service_workflows w ON w.service_id=s.id CROSS JOIN LATERAL jsonb_array_elements(w.stages) st
 UNION ALL SELECT h.queue_code,s.direction_id FROM services s JOIN service_handoffs h ON h.service_id=s.id
 UNION ALL SELECT queue_id,direction_id FROM tasks
), owners AS (
 SELECT code,min(owner) AS owner FROM usage GROUP BY code HAVING count(DISTINCT owner)=1
)
UPDATE queues q SET direction_id=o.owner FROM owners o WHERE o.code=q.code;

-- Existing assignments retain their original scope until the next handoff.
ALTER TABLE tasks ADD COLUMN stage_direction_id bigint REFERENCES directions(id) ON DELETE RESTRICT;
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION task_stage_allows(task_key bigint, candidate uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((
   SELECT COALESCE((
     SELECT (NOT (stage ? 'executor_uuids' OR stage ? 'executor_group_ids'))
       OR COALESCE(stage->'executor_uuids' ? candidate::text, false)
       OR EXISTS (
         SELECT FROM task_access_sources a
         WHERE a.scope=COALESCE(t.stage_direction_id,t.direction_id)::text AND a.role='executor' AND a.user_uuid=candidate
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
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION task_stage_allows(task_key bigint, candidate uuid)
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

ALTER TABLE tasks DROP COLUMN stage_direction_id;
ALTER TABLE queues DROP COLUMN direction_id;
