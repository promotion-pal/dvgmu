-- +goose Up
CREATE TABLE protected_access_scopes (
    scope text PRIMARY KEY, revision bigint NOT NULL DEFAULT 0
);
INSERT INTO protected_access_scopes(scope) VALUES ('analytics'),('audit'),('monitor'),('payslip_question');
CREATE TABLE protected_access_reviewers (
    actor uuid REFERENCES profiles, scope text REFERENCES protected_access_scopes,
    PRIMARY KEY(actor,scope)
);
CREATE TABLE protected_access_managers (
    actor uuid REFERENCES profiles, scope text REFERENCES protected_access_scopes CHECK (scope <> 'analytics'),
    PRIMARY KEY(actor,scope)
);
CREATE TABLE protected_access_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scope text NOT NULL REFERENCES protected_access_scopes,
    name text NOT NULL CHECK(btrim(name) <> ''),
    individual boolean NOT NULL DEFAULT false,
    reason text NOT NULL CHECK(btrim(reason) <> ''),
    expires_at timestamptz
);
CREATE UNIQUE INDEX protected_group_names ON protected_access_groups(scope,lower(name)) WHERE NOT individual;
CREATE TABLE protected_access_members (
    group_id uuid REFERENCES protected_access_groups ON DELETE CASCADE,
    actor uuid REFERENCES profiles,
    PRIMARY KEY(group_id,actor)
);
CREATE INDEX protected_member_lookup ON protected_access_members(actor);
CREATE TABLE protected_access_rights (
    group_id uuid NOT NULL REFERENCES protected_access_groups ON DELETE CASCADE,
    permission text NOT NULL CHECK(permission IN ('university_summary','unit_summary','unit_detail','audit','monitor','payslip_question')),
    unit text REFERENCES units,
    CHECK ((permission='university_summary') = (unit IS NULL)),
    UNIQUE NULLS NOT DISTINCT(group_id,permission,unit)
);

CREATE VIEW active_protected_access AS
SELECT m.actor,g.scope,r.permission,r.unit
FROM protected_access_groups g
JOIN protected_access_members m ON m.group_id=g.id
JOIN protected_access_rights r ON r.group_id=g.id
WHERE g.expires_at IS NULL OR g.expires_at>statement_timestamp();

CREATE VIEW effective_grants AS
SELECT actor,permission,unit FROM grants
UNION
SELECT actor,permission,unit FROM active_protected_access WHERE scope=permission;

CREATE VIEW effective_payroll_analytics_grants AS
SELECT actor,permission,unit FROM payroll_analytics_grants
UNION
SELECT actor,code::smallint,unit FROM active_protected_access
JOIN (VALUES ('university_summary',1),('unit_summary',2),('unit_detail',3)) p(permission,code) USING(permission)
WHERE scope='analytics';

CREATE TABLE protected_access_proposals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scope text NOT NULL REFERENCES protected_access_scopes,
    revision bigint NOT NULL,
    author uuid NOT NULL REFERENCES profiles,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    change jsonb NOT NULL,
    decided_by uuid REFERENCES profiles,
    approved boolean,
    CHECK (approved IS DISTINCT FROM true OR (decided_by IS NOT NULL AND author<>decided_by))
);
CREATE TABLE protected_access_events (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    scope text NOT NULL REFERENCES protected_access_scopes,
    actor uuid NOT NULL REFERENCES profiles,
    action text NOT NULL,
    proposal uuid REFERENCES protected_access_proposals,
    reason text NOT NULL,
    group_name text NOT NULL,
    before_group jsonb, after_group jsonb
);
CREATE INDEX protected_access_history ON protected_access_events(scope,seq);
