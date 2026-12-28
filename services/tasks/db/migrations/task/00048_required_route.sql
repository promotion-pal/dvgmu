-- +goose Up
ALTER TABLE services ADD COLUMN required_route boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE services DROP COLUMN required_route;
