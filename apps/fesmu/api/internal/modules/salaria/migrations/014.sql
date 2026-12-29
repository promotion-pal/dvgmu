-- +goose Up
-- Keep the existing document stream on first resolution. One MDM post can
-- only be bound to one appointment, including concurrent/repeated imports.
CREATE TABLE mdm_assignment_links (
    employee_id bigint PRIMARY KEY CHECK(employee_id>0),
    person text NOT NULL, assignment text NOT NULL, unit text NOT NULL, owner uuid NOT NULL,
    UNIQUE(person,assignment,unit,owner),
    FOREIGN KEY(person,assignment,unit,owner) REFERENCES mappings
);
