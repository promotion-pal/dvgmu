-- +goose Up
DROP INDEX IF EXISTS uq_dorm_reg_user_month;
CREATE INDEX idx_dormitory_registrations_user_month
    ON dormitory_registrations (user_id, duty_date);
ALTER TABLE dormitory_registrations
    DROP COLUMN IF EXISTS record_book,
    DROP COLUMN IF EXISTS by_admin;

-- +goose Down
ALTER TABLE dormitory_registrations
    ADD COLUMN record_book TEXT NOT NULL DEFAULT '',
    ADD COLUMN by_admin BOOLEAN NOT NULL DEFAULT false;
DROP INDEX IF EXISTS idx_dormitory_registrations_user_month;
CREATE INDEX idx_dormitory_registrations_user_month
    ON dormitory_registrations (user_id, date_trunc('month', duty_date::timestamp))
    WHERE NOT by_admin;
