-- +goose Up
-- The full interactive example uses its own immutable snapshots. The local
-- exchange keeps its existing documents, expected periods and transition tests.
ALTER TABLE units ADD COLUMN example_only boolean NOT NULL DEFAULT false;
CREATE TABLE payroll_example_months (
    scenario text NOT NULL,
    period text NOT NULL,
    waiting boolean NOT NULL,
    PRIMARY KEY (scenario, period)
);
CREATE TABLE payroll_example_documents (
    scenario text NOT NULL,
    period text NOT NULL,
    unit text NOT NULL REFERENCES units,
    doc text NOT NULL,
    person text NOT NULL,
    document jsonb NOT NULL,
    PRIMARY KEY (scenario, period, unit, doc),
    FOREIGN KEY (scenario, period) REFERENCES payroll_example_months
);
CREATE INDEX payroll_example_person ON payroll_example_documents(scenario, period, unit, person);

CREATE TABLE payroll_example_audit (
    seq bigint PRIMARY KEY DEFAULT nextval('audit_seq_seq'),
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor uuid NOT NULL REFERENCES profiles,
    unit text NOT NULL,
    period text NOT NULL,
    scenario text NOT NULL,
    doc text NOT NULL,
    version bigint NOT NULL,
    action text NOT NULL CHECK (action IN ('payroll_roster', 'payroll_person')),
    FOREIGN KEY (scenario, period, unit, doc) REFERENCES payroll_example_documents
);
CREATE INDEX payroll_example_audit_unit_seq ON payroll_example_audit(unit, seq DESC);
