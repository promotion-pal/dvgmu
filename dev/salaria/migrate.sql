-- Apply migration to both existing and newly initialized local volumes.
BEGIN;
SELECT pg_advisory_xact_lock(705162);
CREATE TEMP TABLE fixture_staff (owner uuid, name text, person text, unit text) ON COMMIT DROP;
\copy fixture_staff (owner, name, person, unit) FROM '/fixtures/staff.csv' WITH (FORMAT CSV)
CREATE TEMP TABLE new_fixture_profiles ON COMMIT DROP AS
WITH inserted AS (
    INSERT INTO profiles (id, name) SELECT owner, name FROM fixture_staff
    ON CONFLICT (id) DO NOTHING RETURNING id
) SELECT id FROM inserted;
INSERT INTO mappings (person, assignment, unit, owner)
SELECT person, 'main', unit, owner FROM fixture_staff ON CONFLICT (person, assignment, unit, owner) DO NOTHING;
SELECT to_regclass('verified_pdfs') IS NULL AS needs_upgrade \gset
\if :needs_upgrade
\i /fixtures/002.sql
GRANT SELECT ON verified_pdfs TO salaria_reader, salaria_writer;
\endif
CREATE TEMP TABLE fixture_pdfs (LIKE verified_pdfs) ON COMMIT DROP;
\copy fixture_pdfs FROM '/fixtures/verified-pdfs.csv' WITH (FORMAT csv)
INSERT INTO verified_pdfs SELECT * FROM fixture_pdfs ON CONFLICT (doc, version) DO NOTHING;
SELECT to_regclass('expected_payroll_periods') IS NULL AS needs_expected_payroll \gset
\if :needs_expected_payroll
\i /fixtures/003.sql
GRANT SELECT ON expected_payroll_periods, expected_payroll_documents TO salaria_reader;
\endif
-- Add fixture coverage to existing local volumes without replacing their lists.
CREATE TEMP TABLE fixture_periods (LIKE expected_payroll_periods) ON COMMIT DROP;
CREATE TEMP TABLE fixture_documents (LIKE expected_payroll_documents) ON COMMIT DROP;
\copy fixture_periods (unit, period) FROM '/fixtures/expected-periods.csv' WITH (FORMAT CSV)
\copy fixture_documents (unit, period, person, assignment, doc) FROM '/fixtures/expected-documents.csv' WITH (FORMAT CSV)
INSERT INTO expected_payroll_periods SELECT unit, period FROM fixture_periods ON CONFLICT (unit, period) DO NOTHING;
INSERT INTO expected_payroll_documents (unit, period, person, assignment, doc)
SELECT unit, period, person, assignment, doc FROM fixture_documents ON CONFLICT (doc) DO NOTHING;
SELECT to_regclass('payroll_access_changes') IS NULL AS needs_payroll_access \gset
\if :needs_payroll_access
\i /fixtures/004.sql
\i /fixtures/payroll-access.sql
GRANT SELECT ON payroll_access_managers, payroll_analytics_grants, payroll_access_changes TO salaria_reader;
GRANT INSERT, DELETE ON payroll_analytics_grants TO salaria_reader;
GRANT INSERT ON payroll_access_changes TO salaria_reader;
\endif
SELECT to_regclass('payroll_example_months') IS NULL AS needs_payroll_example \gset
\if :needs_payroll_example
\i /fixtures/005.sql
CREATE TEMP TABLE example_units (id text, name text) ON COMMIT DROP;
\copy example_units FROM '/fixtures/example-units.csv' WITH (FORMAT CSV)
INSERT INTO units(id,name,example_only) SELECT id,name,true FROM example_units ON CONFLICT (id) DO NOTHING;
\copy payroll_example_months FROM '/fixtures/example-months.csv' WITH (FORMAT CSV)
\copy payroll_example_documents (scenario,period,unit,doc,person,document) FROM '/fixtures/example-documents.csv' WITH (FORMAT CSV)
INSERT INTO payroll_analytics_grants
SELECT g.actor,2,u.id FROM payroll_analytics_grants g JOIN profiles p ON p.id=g.actor CROSS JOIN units u
WHERE p.name='Громов Алексей' AND p.id IN ('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000017')
AND g.permission=1 AND NOT u.example_only
AND NOT EXISTS (SELECT 1 FROM payroll_access_changes c WHERE c.subject=g.actor)
ON CONFLICT DO NOTHING;
GRANT SELECT ON payroll_example_months,payroll_example_documents,payroll_example_audit TO salaria_reader;
GRANT INSERT ON payroll_example_audit TO salaria_reader;
\endif
SELECT to_regclass('payslip_questions') IS NULL AS needs_payslip_questions \gset
\if :needs_payslip_questions
\i /fixtures/006.sql
INSERT INTO profiles VALUES
('00000000-0000-4000-8000-000000000010','Кузнецова Ирина')
ON CONFLICT DO NOTHING;
INSERT INTO grants VALUES
('00000000-0000-4000-8000-000000000010','payslip_question','nursing')
ON CONFLICT DO NOTHING;
GRANT SELECT, INSERT ON payslip_questions TO salaria_reader;
GRANT UPDATE (reply, replied, answered_by) ON payslip_questions TO salaria_reader;
\endif
SELECT NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid='audit'::regclass
    AND conname='audit_action_check'
    AND obj_description(oid, 'pg_constraint')='Salaria payroll analytics and questions audit'
) AS needs_payroll_audit \gset
\if :needs_payroll_audit
\i /fixtures/007.sql
\endif
SELECT to_regclass('staffing_sectors') IS NULL AS needs_staffing \gset
\if :needs_staffing
\i /fixtures/008.sql
GRANT SELECT ON staffing_sectors, staffing_assignments TO salaria_reader;
\endif
\i /fixtures/staffing-fixture.sql
SELECT to_regclass('payroll_assignment_categories') IS NULL AS needs_categories \gset
\if :needs_categories
\i /fixtures/009.sql
\i /fixtures/category-fixture.sql
GRANT SELECT ON payroll_assignment_categories TO salaria_reader;
\endif
-- Initialize categories for new fixture profiles only, preserving later HR imports.
INSERT INTO payroll_assignment_categories(unit,period,person,assignment,owner,category)
SELECT m.unit,to_char(month,'YYYY-MM'),m.person,m.assignment,m.owner,f.category
FROM (VALUES ('local-payroll-111','aup'),('local-payroll-112','aup'),
             ('local-payroll-113','research'),('local-payroll-114','research')) f(person,category)
JOIN mappings m ON m.person=f.person AND m.assignment='main'
JOIN new_fixture_profiles n ON n.id=m.owner
CROSS JOIN generate_series(date '2026-01-01', date '2026-12-01', interval '1 month') month;
SELECT to_regclass('protected_access_scopes') IS NULL AS needs_protected_access \gset
\if :needs_protected_access
\i /fixtures/011.sql
GRANT SELECT ON protected_access_reviewers,protected_access_scopes,protected_access_managers,protected_access_groups,
    protected_access_members,protected_access_rights,protected_access_proposals,protected_access_events,
    effective_grants,effective_payroll_analytics_grants TO salaria_reader;
GRANT UPDATE(revision) ON protected_access_scopes TO salaria_reader;
GRANT INSERT,DELETE ON protected_access_groups,protected_access_members,protected_access_rights TO salaria_reader;
GRANT INSERT ON protected_access_proposals,protected_access_events TO salaria_reader;
GRANT UPDATE(decided_by,approved) ON protected_access_proposals TO salaria_reader;
REVOKE INSERT ON payroll_analytics_grants FROM salaria_reader;
GRANT DELETE ON grants TO salaria_reader;
\endif
SELECT to_regclass('inbox_outbox') IS NULL AS needs_inbox \gset
\if :needs_inbox
\i /fixtures/012.sql
GRANT INSERT ON inbox_outbox TO salaria_writer;
GRANT SELECT,DELETE,UPDATE(attempts,retry_at) ON inbox_outbox TO salaria_reader;
\endif
SELECT to_regclass('payslip_directory') IS NULL AS needs_import \gset
\if :needs_import
\i /fixtures/013.sql

GRANT INSERT ON audit TO salaria_writer;
GRANT USAGE ON SEQUENCE audit_seq_seq TO salaria_writer;
\if :{?shared_salaria}
-- On the shared stand the group is created after MDM units are loaded.
\else
WITH g AS (
 INSERT INTO protected_access_groups(scope,name,reason)
 VALUES ('payslip_import','Загрузка расчётных листков','Бухгалтерия локального стенда') RETURNING id
), members AS (
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000010' FROM g
)
INSERT INTO protected_access_rights SELECT g.id,'payslip_import',u.id FROM g CROSS JOIN units u WHERE NOT u.example_only;
\endif
\endif
SELECT to_regclass('mdm_assignment_links') IS NULL AS needs_mdm_links \gset
\if :needs_mdm_links
\i /fixtures/014.sql
REVOKE SELECT ON payslip_directory FROM salaria_writer;
GRANT SELECT ON profiles,units,effective_grants,expected_payroll_documents,mdm_assignment_links TO salaria_writer;
GRANT INSERT ON profiles,mappings,mdm_assignment_links TO salaria_writer;
\endif
SELECT to_regclass('xlsx_log') IS NULL AS needs_import_history \gset
\if :needs_import_history
\i /fixtures/015.sql
GRANT SELECT,INSERT ON xlsx_sources TO salaria_writer;
GRANT INSERT ON xlsx_log TO salaria_writer;
GRANT USAGE ON SEQUENCE xlsx_log_seq_seq TO salaria_writer;
GRANT SELECT ON xlsx_log TO salaria_reader;
\endif
COMMIT;
