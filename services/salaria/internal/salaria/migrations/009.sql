-- +goose Up
CREATE TABLE payroll_assignment_categories (
    unit text NOT NULL,
    period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    person text NOT NULL,
    assignment text NOT NULL,
    owner uuid NOT NULL,
    category text NOT NULL CHECK (category IN ('pps','research','aup','support','technical','other')),
    PRIMARY KEY (unit,period,person,assignment,owner),
    FOREIGN KEY (person,assignment,unit,owner) REFERENCES mappings
);
