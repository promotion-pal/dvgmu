-- Run with psql -v ON_ERROR_STOP=1. See README for the required variables.
-- Run once per payroll unit after verifying the administrator's UUID in MDM.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE bootstrap_check (
  author_id uuid NOT NULL, reviewer_id uuid NOT NULL, department int CHECK(department>0),
  CHECK(author_id<>reviewer_id)
) ON COMMIT DROP;
INSERT INTO bootstrap_check VALUES (:'actor', :'reviewer', :'department');
INSERT INTO profiles(id,name) VALUES (:'actor', :'actor_name') ON CONFLICT DO NOTHING;
INSERT INTO units(id,name) VALUES ('mdm-' || (:'department'::integer)::text, :'unit_name')
ON CONFLICT DO NOTHING;
INSERT INTO payroll_access_managers(actor) VALUES (:'actor') ON CONFLICT DO NOTHING;
INSERT INTO protected_access_managers(actor,scope)
SELECT :'actor'::uuid,scope FROM protected_access_scopes WHERE scope<>'analytics'
ON CONFLICT DO NOTHING;
INSERT INTO profiles(id,name) VALUES (:'reviewer', :'reviewer_name') ON CONFLICT DO NOTHING;
INSERT INTO protected_access_reviewers(actor,scope)
SELECT :'reviewer'::uuid,scope FROM protected_access_scopes
ON CONFLICT DO NOTHING;
COMMIT;
