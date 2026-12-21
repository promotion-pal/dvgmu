-- +goose Up
CREATE TABLE hall_displacements (
    booking_id bigint PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE hall_displacements;
