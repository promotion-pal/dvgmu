-- +goose Up
CREATE TABLE IF NOT EXISTS certificate_catalog (
    type integer PRIMARY KEY,
    label varchar(120) NOT NULL,
    archived boolean NOT NULL DEFAULT false,
    destination integer NOT NULL DEFAULT -1 CHECK(destination IN (-1,0,10,20,30,40,71)),
    revision integer NOT NULL DEFAULT 1
);
INSERT INTO certificate_catalog(type,label) VALUES (6,'Об обучении'),(7,'О зачислении') ON CONFLICT (type) DO NOTHING;
ALTER TABLE certificate_orders ADD COLUMN IF NOT EXISTS destination integer NOT NULL DEFAULT -1,
    ADD COLUMN IF NOT EXISTS catalog_revision integer NOT NULL DEFAULT 0;
-- +goose Down
ALTER TABLE certificate_orders DROP COLUMN destination, DROP COLUMN catalog_revision;
DROP TABLE certificate_catalog;
