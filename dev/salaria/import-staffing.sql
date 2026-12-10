-- Replace one unit/month using the MDM employee-roster.csv layout and explicit mappings.
\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(705162);
CREATE TEMP TABLE sector_input (sector text PRIMARY KEY, name text NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE roster_input (source_key text PRIMARY KEY, source_row int, full_name text,
    department text, department_title text, position int, position_title text,
    status int, source_status text, employment_details text) ON COMMIT DROP;
CREATE TEMP TABLE link_input (source_key text PRIMARY KEY REFERENCES roster_input,
    person text NOT NULL, assignment text NOT NULL, owner uuid NOT NULL) ON COMMIT DROP;
\copy sector_input FROM '/staffing/sectors.csv' WITH (FORMAT CSV, HEADER)
\copy roster_input FROM '/staffing/employee-roster.csv' WITH (FORMAT CSV, HEADER)
\copy link_input FROM '/staffing/links.csv' WITH (FORMAT CSV, HEADER)

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM link_input JOIN roster_input USING (source_key)
               LEFT JOIN sector_input ON sector=department WHERE sector IS NULL) THEN
        RAISE EXCEPTION 'A linked assignment belongs to a department outside the sector list';
    END IF;
END $$;
DELETE FROM staffing_sectors WHERE unit=:'unit' AND period=:'period';
INSERT INTO staffing_sectors(unit, period, sector, name)
SELECT :'unit', :'period', sector, name FROM sector_input;
INSERT INTO staffing_assignments(unit, period, sector, source_key, person, assignment, owner)
SELECT :'unit', :'period', r.department, r.source_key, l.person, l.assignment, l.owner
FROM roster_input r JOIN sector_input s ON s.sector=r.department
LEFT JOIN link_input l USING (source_key);
\if :{?categories}
CREATE TEMP TABLE category_input (source_key text PRIMARY KEY REFERENCES link_input, category text NOT NULL) ON COMMIT DROP;
\copy category_input FROM '/staffing/categories.csv' WITH (FORMAT CSV, HEADER)
DELETE FROM payroll_assignment_categories WHERE unit=:'unit' AND period=:'period';
INSERT INTO payroll_assignment_categories(unit,period,person,assignment,owner,category)
SELECT :'unit', :'period', l.person, l.assignment, l.owner, c.category
FROM category_input c JOIN link_input l USING(source_key);
\endif
COMMIT;
