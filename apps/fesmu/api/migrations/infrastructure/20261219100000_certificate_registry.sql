-- +goose Up
CREATE SEQUENCE certificate_registry_number_seq;
ALTER TABLE certificate_orders
    ADD COLUMN registry_number bigint UNIQUE,
    ADD COLUMN registered_at timestamptz,
    ADD CONSTRAINT certificate_registry_complete CHECK ((registry_number IS NULL) = (registered_at IS NULL));

-- +goose Down
ALTER TABLE certificate_orders DROP COLUMN registry_number, DROP COLUMN registered_at;
DROP SEQUENCE certificate_registry_number_seq;
