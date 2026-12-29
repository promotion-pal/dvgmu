-- +goose Up
-- Bounds are inclusive payroll months. NULL preserves an undated legacy roster.
ALTER TABLE employees ADD COLUMN payroll_first varchar(7),
 ADD COLUMN payroll_last varchar(7), ADD COLUMN payroll_legacy_assignment varchar(120),
 ADD CONSTRAINT payroll_period_order CHECK (
   (payroll_first IS NULL OR payroll_first ~ '^[0-9]{4}-(0[1-9]|1[012])$') AND
   (payroll_last IS NULL OR payroll_last ~ '^[0-9]{4}-(0[1-9]|1[012])$') AND
   (payroll_first IS NULL OR payroll_last IS NULL OR payroll_first<=payroll_last)
 );
CREATE UNIQUE INDEX payroll_legacy_key ON employees(user_id,department,payroll_legacy_assignment)
 WHERE payroll_legacy_assignment IS NOT NULL;
-- +goose Down
ALTER TABLE employees DROP COLUMN payroll_first, DROP COLUMN payroll_last, DROP COLUMN payroll_legacy_assignment;
