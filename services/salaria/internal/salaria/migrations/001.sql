-- +goose Up
CREATE TABLE profiles (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE units (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE mappings (
    person text NOT NULL, assignment text NOT NULL, unit text REFERENCES units,
    owner uuid REFERENCES profiles, PRIMARY KEY(person, assignment, unit, owner)
);
CREATE TABLE grants (
    actor uuid REFERENCES profiles, permission text CHECK (permission IN ('monitor','audit')),
    unit text REFERENCES units, PRIMARY KEY(actor, permission, unit)
);
CREATE TABLE exchange (
    seq bigserial PRIMARY KEY, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    event text NOT NULL UNIQUE, fingerprint bytea NOT NULL, unit text NOT NULL REFERENCES units,
    period text NOT NULL, doc text NOT NULL, version bigint NOT NULL, owner uuid REFERENCES profiles,
    result text NOT NULL, expected text NOT NULL DEFAULT ''
);
CREATE TABLE revisions (
    doc text, version bigint CHECK (version>0), period text NOT NULL,
    person text NOT NULL, assignment text NOT NULL, unit text NOT NULL REFERENCES units,
    owner uuid NOT NULL REFERENCES profiles, document bytea NOT NULL, active boolean NOT NULL,
    corrected boolean NOT NULL, pdf bytea, exchange_seq bigint NOT NULL UNIQUE REFERENCES exchange,
    PRIMARY KEY(doc, version), CHECK (active OR pdf IS NULL)
);
CREATE VIEW current_documents AS
    SELECT DISTINCT ON (doc) * FROM revisions ORDER BY doc, version DESC;
CREATE TABLE statuses (
    owner uuid REFERENCES profiles, unit text REFERENCES units, period text,
    sequence bigint NOT NULL, kind text NOT NULL, expected text NOT NULL,
    PRIMARY KEY (owner,unit,period)
);
CREATE TABLE audit (
    seq bigserial PRIMARY KEY, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor uuid NOT NULL REFERENCES profiles, owner uuid NOT NULL REFERENCES profiles,
    unit text NOT NULL REFERENCES units, action text NOT NULL CHECK (action IN ('view','download')),
    doc text NOT NULL, version bigint NOT NULL, period text NOT NULL,
    FOREIGN KEY (doc,version) REFERENCES revisions
);
CREATE INDEX exchange_unit_seq ON exchange(unit, seq DESC);
CREATE INDEX audit_unit_seq ON audit(unit, seq DESC);
