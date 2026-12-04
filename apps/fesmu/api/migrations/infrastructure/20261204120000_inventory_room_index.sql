-- +goose Up
CREATE INDEX inventories_infrastructure_idx ON inventories (infrastructure_id);

-- +goose Down
DROP INDEX inventories_infrastructure_idx;
