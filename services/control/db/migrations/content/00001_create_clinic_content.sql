-- +goose Up
CREATE TABLE clinic_content (
    id BIGSERIAL PRIMARY KEY,
    collection VARCHAR(80) NOT NULL,
    slug VARCHAR(180) NOT NULL,
    title VARCHAR(300) NOT NULL,
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_clinic_content_collection_slug UNIQUE (collection, slug)
);

CREATE INDEX idx_clinic_content_collection_status_order
    ON clinic_content (collection, status, sort_order, id);

-- +goose Down
DROP TABLE clinic_content;
