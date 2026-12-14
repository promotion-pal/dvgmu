-- +goose Up
ALTER TABLE services ADD COLUMN auto_priority_rules jsonb NOT NULL DEFAULT '{}';

-- +goose Down
ALTER TABLE services DROP COLUMN auto_priority_rules;
