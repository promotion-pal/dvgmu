-- +goose Up
-- A period row confirms the list of expected documents, even when it is empty.
CREATE TABLE expected_payroll_periods (
    unit text REFERENCES units,
    period text CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND left(period, 4) <> '0000'),
    PRIMARY KEY (unit, period)
);

CREATE TABLE expected_payroll_documents (
    doc text PRIMARY KEY CHECK (doc <> ''),
    unit text NOT NULL,
    period text NOT NULL,
    person text NOT NULL CHECK (person <> ''),
    assignment text NOT NULL CHECK (assignment <> ''),
    FOREIGN KEY (unit, period) REFERENCES expected_payroll_periods
);

CREATE INDEX expected_payroll_documents_unit_period ON expected_payroll_documents(unit, period);
