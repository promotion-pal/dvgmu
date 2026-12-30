-- +goose Up
-- Backfill only unique assignments. Never guess how to split a legacy
-- unit-wide status when there are several possible owners/appointments.
ALTER TABLE statuses ADD COLUMN person text NOT NULL DEFAULT '';
ALTER TABLE statuses ADD COLUMN assignment text NOT NULL DEFAULT '';
ALTER TABLE statuses ADD COLUMN job text NOT NULL DEFAULT '';
WITH resolved AS (
    SELECT owner,unit,min(person) AS person,min(assignment) AS assignment
    FROM mappings
    WHERE person IN (SELECT person FROM mappings GROUP BY person HAVING count(DISTINCT owner)=1)
    GROUP BY owner,unit HAVING count(*)=1
)
UPDATE statuses s SET person=r.person,assignment=r.assignment
FROM resolved r WHERE s.owner=r.owner AND s.unit=r.unit;
UPDATE statuses SET job='Назначение не уточнено' WHERE assignment='';
ALTER TABLE statuses ALTER COLUMN person DROP DEFAULT;
ALTER TABLE statuses ALTER COLUMN assignment DROP DEFAULT;
ALTER TABLE statuses DROP CONSTRAINT statuses_pkey;
ALTER TABLE statuses ADD PRIMARY KEY (owner,unit,person,assignment,period);

-- Trusted local fixtures. Neither the importer nor the portal can edit these.
CREATE TABLE verified_pdfs (
    doc text, version bigint, period text NOT NULL, owner uuid NOT NULL,
    person text NOT NULL, assignment text NOT NULL, unit text NOT NULL,
    document_hash bytea NOT NULL CHECK(octet_length(document_hash)=32),
    pdf_hash bytea NOT NULL CHECK(octet_length(pdf_hash)=32),
    PRIMARY KEY (doc,version)
);
CREATE FUNCTION pdf_matches(text,bigint,text,uuid,text,text,text,bytea,bytea)
RETURNS boolean LANGUAGE sql STABLE STRICT AS $$
    SELECT EXISTS(SELECT 1 FROM verified_pdfs
        WHERE doc=$1 AND version=$2 AND period=$3 AND owner=$4
          AND person=$5 AND assignment=$6 AND unit=$7
          AND document_hash=sha256($8) AND pdf_hash=sha256($9))
$$;

-- Also protect revisions that predate this migration.
CREATE OR REPLACE VIEW current_documents AS
SELECT doc,version,period,person,assignment,unit,owner,document,active,corrected,
       CASE WHEN pdf_matches(doc,version,period,owner,person,assignment,unit,document,pdf) THEN pdf END AS pdf,
       exchange_seq
FROM (SELECT DISTINCT ON (doc) * FROM revisions ORDER BY doc,version DESC) latest;
