\getenv reader_password READER_PASSWORD
\getenv writer_password WRITER_PASSWORD
SELECT 'CREATE ROLE salaria_reader LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='salaria_reader') \gexec
SELECT 'CREATE ROLE salaria_writer LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='salaria_writer') \gexec
ALTER ROLE salaria_reader PASSWORD :'reader_password';
ALTER ROLE salaria_writer PASSWORD :'writer_password';
REVOKE ALL ON DATABASE salaria FROM PUBLIC;
GRANT CONNECT ON DATABASE salaria TO salaria_reader,salaria_writer;
GRANT SELECT ON profiles,units,grants,current_documents,exchange,audit,statuses TO salaria_reader;
GRANT INSERT ON audit TO salaria_reader;
GRANT USAGE ON SEQUENCE audit_seq_seq TO salaria_reader;
GRANT SELECT ON mappings,current_documents,exchange,statuses TO salaria_writer;
GRANT INSERT ON revisions,exchange,statuses TO salaria_writer;
GRANT UPDATE ON statuses TO salaria_writer;
GRANT USAGE ON SEQUENCE exchange_seq_seq TO salaria_writer;
GRANT SELECT ON verified_pdfs TO salaria_reader, salaria_writer;
GRANT SELECT ON expected_payroll_periods, expected_payroll_documents TO salaria_reader;
GRANT SELECT ON payroll_access_managers, payroll_analytics_grants, payroll_access_changes TO salaria_reader;
GRANT INSERT, DELETE ON payroll_analytics_grants TO salaria_reader;
GRANT INSERT ON payroll_access_changes TO salaria_reader;
GRANT SELECT ON payroll_example_months,payroll_example_documents,payroll_example_audit TO salaria_reader;
GRANT INSERT ON payroll_example_audit TO salaria_reader;
GRANT SELECT, INSERT ON payslip_questions TO salaria_reader;
GRANT UPDATE (reply, replied, answered_by) ON payslip_questions TO salaria_reader;
GRANT SELECT ON staffing_sectors, staffing_assignments TO salaria_reader;
GRANT SELECT ON payroll_assignment_categories TO salaria_reader;
GRANT SELECT ON protected_access_reviewers,protected_access_scopes,protected_access_managers,protected_access_groups,
    protected_access_members,protected_access_rights,protected_access_proposals,protected_access_events,
    effective_grants,effective_payroll_analytics_grants TO salaria_reader;
GRANT UPDATE(revision) ON protected_access_scopes TO salaria_reader;
GRANT INSERT,DELETE ON protected_access_groups,protected_access_members,protected_access_rights TO salaria_reader;
GRANT INSERT ON protected_access_proposals,protected_access_events TO salaria_reader;
GRANT UPDATE(decided_by,approved) ON protected_access_proposals TO salaria_reader;
GRANT DELETE ON grants TO salaria_reader;
GRANT INSERT ON inbox_outbox TO salaria_writer;
GRANT SELECT,DELETE,UPDATE(attempts,retry_at) ON inbox_outbox TO salaria_reader;
GRANT INSERT ON audit TO salaria_writer;
GRANT USAGE ON SEQUENCE audit_seq_seq TO salaria_writer;
GRANT SELECT ON profiles,units,effective_grants,expected_payroll_documents,mdm_assignment_links TO salaria_writer;
GRANT INSERT ON profiles,mappings,mdm_assignment_links TO salaria_writer;
GRANT SELECT,INSERT ON xlsx_sources TO salaria_writer;
GRANT INSERT ON xlsx_log TO salaria_writer;
GRANT USAGE ON SEQUENCE xlsx_log_seq_seq TO salaria_writer;
GRANT SELECT ON xlsx_log TO salaria_reader;
