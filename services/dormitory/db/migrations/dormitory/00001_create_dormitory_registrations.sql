-- +goose Up
CREATE TABLE dormitory_registrations (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    room INTEGER NOT NULL,
    record_book TEXT NOT NULL DEFAULT '',
    duty_date DATE NOT NULL,
    floor INTEGER NOT NULL,
    by_admin BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_dormitory_registrations_user_id ON dormitory_registrations (user_id);
CREATE UNIQUE INDEX uq_dorm_reg_floor_date ON dormitory_registrations (floor, duty_date);
CREATE UNIQUE INDEX uq_dorm_reg_user_month
    ON dormitory_registrations (user_id, date_trunc('month', duty_date::timestamp))
    WHERE NOT by_admin;

-- +goose Down
DROP TABLE dormitory_registrations;
