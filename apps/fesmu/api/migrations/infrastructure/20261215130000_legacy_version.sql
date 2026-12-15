-- +goose Up
-- Two branches used this version for different tables. Apply both guarded
-- migrations after 20261215140000 even on databases with this version recorded.
SELECT 1;
-- +goose Down
SELECT 1;
