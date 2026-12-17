-- +goose Up
ALTER TABLE purchases ADD COLUMN user_id BIGINT;
CREATE INDEX idx_purchases_user_id ON purchases (user_id);

-- +goose Down
DROP INDEX idx_purchases_user_id;
ALTER TABLE purchases DROP COLUMN user_id;
