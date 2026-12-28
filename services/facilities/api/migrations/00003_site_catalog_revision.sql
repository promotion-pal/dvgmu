-- +goose Up
CREATE TABLE site_catalog_revision (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision bigint NOT NULL
);
INSERT INTO site_catalog_revision (revision) VALUES (1);

-- +goose StatementBegin
CREATE FUNCTION advance_site_catalog_revision() RETURNS trigger AS $$
BEGIN
    UPDATE site_catalog_revision SET revision = revision + 1 WHERE singleton;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd
CREATE TRIGGER site_catalog_changed AFTER INSERT OR UPDATE OR DELETE ON sites
    FOR EACH ROW EXECUTE FUNCTION advance_site_catalog_revision();

-- +goose Down
DROP TRIGGER site_catalog_changed ON sites;
DROP FUNCTION advance_site_catalog_revision();
DROP TABLE site_catalog_revision;
