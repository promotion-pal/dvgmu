-- Apply migration to both existing and newly initialized local volumes.
BEGIN;
SELECT pg_advisory_xact_lock(705162);
SELECT to_regclass('verified_pdfs') IS NULL AS needs_upgrade \gset
\if :needs_upgrade
\i /fixtures/002.sql
\copy verified_pdfs FROM '/fixtures/verified-pdfs.csv' WITH (FORMAT csv)
GRANT SELECT ON verified_pdfs TO salaria_reader, salaria_writer;
\endif
SELECT to_regclass('expected_payroll_periods') IS NULL AS needs_expected_payroll \gset
\if :needs_expected_payroll
\i /fixtures/003.sql
\copy expected_payroll_periods (unit, period) FROM '/fixtures/expected-periods.csv' WITH (FORMAT CSV)
\copy expected_payroll_documents (unit, period, person, assignment, doc) FROM '/fixtures/expected-documents.csv' WITH (FORMAT CSV)
GRANT SELECT ON expected_payroll_periods, expected_payroll_documents TO salaria_reader;
\endif
COMMIT;
