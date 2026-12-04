-- Apply migration to both existing and newly initialized local volumes.
BEGIN;
SELECT pg_advisory_xact_lock(705162);
SELECT to_regclass('verified_pdfs') IS NULL AS needs_upgrade \gset
\if :needs_upgrade
\i /fixtures/002.sql
\copy verified_pdfs FROM '/fixtures/verified-pdfs.csv' WITH (FORMAT csv)
GRANT SELECT ON verified_pdfs TO salaria_reader, salaria_writer;
\endif
COMMIT;
