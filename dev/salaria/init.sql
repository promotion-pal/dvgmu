CREATE ROLE portal LOGIN PASSWORD 'local';
CREATE DATABASE mdm OWNER portal;
CREATE DATABASE auth OWNER portal;
CREATE DATABASE fesmu_purchase OWNER portal;
CREATE DATABASE fesmu_infrastructure OWNER portal;
CREATE DATABASE fesmu_tests OWNER portal;
CREATE DATABASE fesmu_exam_tests OWNER portal;
CREATE DATABASE fesmu_library OWNER portal;
CREATE ROLE salaria_reader LOGIN PASSWORD 'local';
CREATE ROLE salaria_writer LOGIN PASSWORD 'local';
CREATE DATABASE fesmu_salaria;
REVOKE ALL ON DATABASE fesmu_salaria FROM PUBLIC;
GRANT CONNECT ON DATABASE fesmu_salaria TO salaria_reader, salaria_writer;
\connect fesmu_salaria
BEGIN;
\i /fixtures/001.sql
\i /fixtures/seed.sql
GRANT SELECT ON profiles,units,grants,current_documents,exchange,audit,statuses TO salaria_reader;
GRANT INSERT ON audit TO salaria_reader;
GRANT USAGE ON SEQUENCE audit_seq_seq TO salaria_reader;
GRANT SELECT ON mappings,current_documents,exchange,statuses TO salaria_writer;
GRANT INSERT ON revisions,exchange,statuses TO salaria_writer;
GRANT UPDATE ON statuses TO salaria_writer;
GRANT USAGE ON SEQUENCE exchange_seq_seq TO salaria_writer;
COMMIT;
