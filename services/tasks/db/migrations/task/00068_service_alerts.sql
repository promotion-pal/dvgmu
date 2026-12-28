-- +goose Up
ALTER TABLE services ADD COLUMN warning_hours integer NOT NULL DEFAULT -1 CHECK(warning_hours BETWEEN -1 AND 8760),
 ADD COLUMN notify_overdue boolean NOT NULL DEFAULT false;
-- +goose Down
ALTER TABLE services DROP COLUMN warning_hours, DROP COLUMN notify_overdue;
