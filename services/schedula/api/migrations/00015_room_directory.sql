-- +goose Up
ALTER TABLE rooms ALTER COLUMN site_id DROP NOT NULL,
    DROP CONSTRAINT rooms_capacity_check,
    ADD CHECK (capacity >= 0),
    DROP CONSTRAINT rooms_site_id_name_key,
    ADD COLUMN directory_revision bigint NOT NULL DEFAULT 0,
    ADD COLUMN directory_pending boolean NOT NULL DEFAULT true,
    ADD COLUMN directory_site_id text,
    ADD COLUMN retired boolean NOT NULL DEFAULT false,
    ADD COLUMN closures jsonb,
    ADD COLUMN location text NOT NULL DEFAULT '';
CREATE TABLE room_directory_cursor (
    singleton boolean PRIMARY KEY CHECK (singleton),
    revision bigint NOT NULL DEFAULT 0
);
INSERT INTO room_directory_cursor (singleton) VALUES (true);

-- +goose Down
DROP TABLE room_directory_cursor;
ALTER TABLE rooms DROP COLUMN directory_revision, DROP COLUMN directory_pending,
    DROP COLUMN directory_site_id, DROP COLUMN retired, DROP COLUMN closures, DROP COLUMN location,
    DROP CONSTRAINT rooms_capacity_check, ADD CHECK (capacity > 0),
    ALTER COLUMN site_id SET NOT NULL, ADD UNIQUE (site_id, name);
