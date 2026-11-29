-- +goose Up
DROP INDEX IF EXISTS uq_dorm_reg_floor_date;
ALTER TABLE dormitory_registrations
    DROP COLUMN IF EXISTS room,
    DROP COLUMN IF EXISTS floor;

-- +goose Down
ALTER TABLE dormitory_registrations
    ADD COLUMN room INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN floor INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_dormitory_registrations_floor_date
    ON dormitory_registrations (floor, duty_date);
