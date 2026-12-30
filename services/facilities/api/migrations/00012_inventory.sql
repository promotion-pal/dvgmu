-- +goose Up
CREATE TABLE IF NOT EXISTS inventories (
 id bigserial PRIMARY KEY, title varchar(255) NOT NULL, description text,
 inventory_number varchar(64) UNIQUE NOT NULL, serial_number varchar(64),
 purchase_price double precision, purchase_date timestamptz, room_id text,
 room_mapping_issue text, infrastructure_id bigint, responsible_user_id bigint,
 status smallint, type smallint, created_at timestamptz, updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS inventories_room_id ON inventories(room_id);

-- +goose Down
-- Preserve existing inventory records.
SELECT 1;
