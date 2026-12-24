-- +goose Up
CREATE TABLE department_room_reviews (
    user_id text NOT NULL,
    department_id integer NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, department_id)
);

-- +goose Down
DROP TABLE department_room_reviews;
