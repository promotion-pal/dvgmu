-- +goose Up
LOCK TABLE document_templates IN SHARE ROW EXCLUSIVE MODE;

-- +goose StatementBegin
CREATE FUNCTION clear_study_scholarship_default(doc JSONB, original_field JSONB) RETURNS JSONB LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_set(doc, '{fields}', jsonb_agg(
        CASE WHEN f.value = original_field THEN f.value - 'defaultValue' ELSE f.value END
        ORDER BY f.ordinality)), doc)
    FROM jsonb_array_elements(doc->'fields') WITH ORDINALITY f;
$$;
-- +goose StatementEnd

WITH seed AS (
    SELECT v.template_id, f.value AS original_field
    FROM document_versions v
    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'fields') f
    WHERE v.created_by = 'system:study-certificate' AND v.version = 1
      AND f.value @> '{"name":"scholarship","defaultValue":"yes"}'::jsonb
), revised AS (
    SELECT t.id, t.draft, v.version, v.snapshot,
        clear_study_scholarship_default(t.draft, seed.original_field) AS draft_next,
        clear_study_scholarship_default(v.snapshot, seed.original_field) AS snapshot_next
    FROM seed
    JOIN document_templates t ON t.id = seed.template_id
    CROSS JOIN LATERAL (
        SELECT version, snapshot FROM document_versions WHERE template_id = t.id ORDER BY version DESC LIMIT 1
    ) v
), published AS (
    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    SELECT id, version + 1, snapshot_next, 'system:study-scholarship'
    FROM revised WHERE snapshot_next <> snapshot
    RETURNING template_id
)
UPDATE document_templates t
SET draft = r.draft_next, revision = t.revision + 1
FROM revised r LEFT JOIN published p ON p.template_id = r.id
WHERE t.id = r.id AND (r.draft_next <> r.draft OR p.template_id IS NOT NULL);

DROP FUNCTION clear_study_scholarship_default(JSONB, JSONB);

-- +goose Down
-- Published snapshots are retained.
SELECT 1;
