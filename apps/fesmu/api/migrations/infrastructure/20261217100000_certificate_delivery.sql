-- +goose Up
ALTER TABLE certificate_orders
    ADD COLUMN delivery_method text NOT NULL DEFAULT 'paper'
    CHECK (delivery_method = 'paper' OR (delivery_method = 'electronic' AND copies = 1));

-- +goose Down
ALTER TABLE certificate_orders DROP COLUMN delivery_method;
