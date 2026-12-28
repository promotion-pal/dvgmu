-- +goose Up
ALTER TABLE certificate_orders
    DROP COLUMN type,
    DROP COLUMN destination,
    DROP COLUMN catalog_revision,
    ADD COLUMN service_id bigint NOT NULL CHECK (service_id > 0),
    ADD COLUMN service_name text NOT NULL CHECK (btrim(service_name) <> ''),
    ADD COLUMN version_id bigint NOT NULL CHECK (version_id > 0);
ALTER TABLE certificate_tasks DROP COLUMN label;
DROP TABLE certificate_catalog;
CREATE TABLE certificate_documents (
    order_id bigint PRIMARY KEY REFERENCES certificate_orders(id) ON DELETE CASCADE,
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 5 AND 4194304)
);

-- +goose Down
DROP TABLE certificate_documents;
CREATE TABLE certificate_catalog (
    type integer PRIMARY KEY,
    label varchar(120) NOT NULL,
    archived boolean NOT NULL DEFAULT false,
    destination integer NOT NULL DEFAULT -1 CHECK(destination IN (-1,0,10,20,30,40,71)),
    revision integer NOT NULL DEFAULT 1
);
INSERT INTO certificate_catalog(type,label) VALUES (6,'Об обучении'),(7,'О зачислении');
ALTER TABLE certificate_tasks ADD COLUMN label text NOT NULL;
ALTER TABLE certificate_orders
    DROP COLUMN service_id,
    DROP COLUMN service_name,
    DROP COLUMN version_id,
    ADD COLUMN type integer NOT NULL,
    ADD COLUMN destination integer NOT NULL DEFAULT -1,
    ADD COLUMN catalog_revision integer NOT NULL DEFAULT 0;
