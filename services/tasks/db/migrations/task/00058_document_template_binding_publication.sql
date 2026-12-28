-- +goose Up
ALTER TABLE service_document_templates
    ADD COLUMN draft BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN published BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE service_document_templates b
SET published = TRUE
WHERE EXISTS (SELECT 1 FROM document_versions v WHERE v.template_id = b.template_id);

ALTER TABLE service_document_templates
    ADD CONSTRAINT service_document_templates_has_binding CHECK (draft OR published);

-- +goose Down
DELETE FROM service_document_templates b
WHERE NOT published AND EXISTS (SELECT 1 FROM document_versions v WHERE v.template_id = b.template_id);

ALTER TABLE service_document_templates
    DROP CONSTRAINT service_document_templates_has_binding,
    DROP COLUMN published,
    DROP COLUMN draft;
