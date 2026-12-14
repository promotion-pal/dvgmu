-- +goose Up
-- NULL preserves legacy estimates. Zero requests a dated roster calculation.
-- A positive value is the count entered by the planner.
ALTER TABLE events ADD COLUMN attendance_override integer CHECK (attendance_override >= 0);

-- +goose Down
ALTER TABLE events DROP COLUMN attendance_override;
