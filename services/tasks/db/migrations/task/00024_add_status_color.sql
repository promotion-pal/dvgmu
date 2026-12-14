-- +goose Up
ALTER TABLE statuses
    ADD COLUMN color VARCHAR(7) NOT NULL DEFAULT '',
    ADD CONSTRAINT statuses_color_check CHECK (color = '' OR color ~ '^#[0-9A-F]{6}$');

-- +goose Down
ALTER TABLE statuses DROP COLUMN color;
