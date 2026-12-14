-- +goose Up
-- Monthly HR snapshots. A department code identifies a sector inside its payroll unit.
CREATE TABLE staffing_sectors (
    unit text NOT NULL REFERENCES units(id),
    period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    sector text NOT NULL CHECK (btrim(sector) <> ''),
    name text NOT NULL CHECK (btrim(name) <> ''),
    PRIMARY KEY (unit, period, sector)
);
CREATE TABLE staffing_assignments (
    unit text NOT NULL,
    period text NOT NULL,
    sector text NOT NULL,
    source_key text NOT NULL CHECK (btrim(source_key) <> ''),
    person text,
    assignment text,
    owner uuid,
    PRIMARY KEY (period, source_key),
    FOREIGN KEY (unit, period, sector) REFERENCES staffing_sectors ON DELETE CASCADE,
    CHECK (num_nonnulls(person, assignment, owner) IN (0, 3)),
    FOREIGN KEY (person, assignment, unit, owner) REFERENCES mappings,
    UNIQUE (unit, period, person, assignment, owner)
);
