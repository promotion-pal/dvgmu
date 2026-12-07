-- +goose Up
ALTER TABLE grants DROP CONSTRAINT grants_permission_check;
ALTER TABLE grants ADD CHECK (permission IN ('monitor', 'audit', 'payslip_question'));

CREATE TABLE payslip_questions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_key uuid NOT NULL,
    owner uuid NOT NULL REFERENCES profiles,
    unit text NOT NULL REFERENCES units,
    period text NOT NULL,
    doc text NOT NULL,
    version bigint NOT NULL,
    job text NOT NULL,
    row_id text NOT NULL,
    row_context bytea,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    created timestamptz NOT NULL DEFAULT clock_timestamp(),
    reply text CHECK (char_length(reply) BETWEEN 1 AND 2000),
    replied timestamptz,
    answered_by uuid REFERENCES profiles,
    FOREIGN KEY (doc, version) REFERENCES revisions,
    UNIQUE (owner, request_key),
    CHECK ((row_id = '') = (row_context IS NULL)),
    CHECK ((reply IS NULL) = (replied IS NULL) AND (reply IS NULL) = (answered_by IS NULL))
);
CREATE INDEX payslip_questions_owner_id ON payslip_questions(owner, id DESC);
CREATE INDEX payslip_questions_unit_id ON payslip_questions(unit, id DESC);
