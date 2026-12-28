-- +goose Up
ALTER TABLE services ADD COLUMN description_required boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE services DROP COLUMN description_required;
