-- +goose Up
CREATE TABLE payroll_access_managers (
    actor uuid PRIMARY KEY REFERENCES profiles
);

CREATE TABLE payroll_analytics_grants (
    actor uuid NOT NULL REFERENCES profiles,
    -- Values from PayrollPermission in salaria.proto.
    permission smallint NOT NULL CHECK (permission IN (1, 2, 3)),
    unit text REFERENCES units,
    CHECK ((permission = 1) = (unit IS NULL)),
    UNIQUE NULLS NOT DISTINCT (actor, permission, unit)
);

CREATE TABLE payroll_access_changes (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor uuid NOT NULL REFERENCES profiles,
    subject uuid NOT NULL REFERENCES profiles,
    before_grants jsonb NOT NULL,
    after_grants jsonb NOT NULL
);

CREATE INDEX payroll_access_changes_subject_seq ON payroll_access_changes(subject, seq DESC);
