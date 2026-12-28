-- +goose Up
CREATE TABLE document_templates (
    id BIGSERIAL PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 1,
    draft JSONB NOT NULL
);

CREATE TABLE document_versions (
    id BIGSERIAL PRIMARY KEY,
    template_id BIGINT NOT NULL REFERENCES document_templates(id),
    version BIGINT NOT NULL,
    snapshot JSONB NOT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (template_id, version)
);

-- +goose StatementBegin
CREATE FUNCTION prevent_document_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'published document versions are immutable';
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER document_version_immutable BEFORE UPDATE OR DELETE ON document_versions
    FOR EACH ROW EXECUTE FUNCTION prevent_document_version_change();

-- +goose Down
DROP TABLE document_versions, document_templates;
DROP FUNCTION prevent_document_version_change();
