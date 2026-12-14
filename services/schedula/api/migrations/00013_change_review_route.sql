-- +goose Up
ALTER TABLE changes
    ADD COLUMN review_route jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN review_step integer NOT NULL DEFAULT 0,
    ADD COLUMN reviews jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN author_name text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE changes
    DROP COLUMN author_name,
    DROP COLUMN reviews,
    DROP COLUMN review_step,
    DROP COLUMN review_route;
