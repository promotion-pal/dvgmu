-- +goose Up
-- +goose StatementBegin
DO $$
DECLARE
    seed RECORD;
    next_draft JSONB;
BEGIN
    SELECT v.template_id, v.snapshot INTO seed
    FROM document_versions v JOIN document_templates t ON t.id = v.template_id
    WHERE v.created_by = 'system:study-certificate' AND v.version = 1
      AND NOT EXISTS (
          SELECT 1 FROM document_versions newer WHERE newer.template_id = v.template_id AND newer.version > v.version
      )
    FOR UPDATE OF t;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    next_draft := seed.snapshot || jsonb_build_object(
        'html', replace(replace(seed.snapshot->>'html',
            $old$________________№ _______________<br>на № ___________от _______________$old$,
            $new$<span class="rule reference-field">{{certificate_date}}&#160;</span> № <span class="rule reference-field">{{certificate_number}}&#160;</span><br>на № <span class="rule reference-number">{{reference_number}}&#160;</span> от <span class="rule reference-field">{{reference_date}}&#160;</span>$new$),
            $old$<span class="rule order-number">&#160;</span><span class="order-date-label">от</span>«<span class="rule blank">&#160;</span>»<span class="rule blank">&#160;</span><span class="rule blank year">&#160;</span>$old$,
            $new$<span class="rule order-number">{{order_number}}&#160;</span><span class="order-date-label">от</span><span class="rule order-date">{{order_date}}&#160;</span>$new$),
        'css', (seed.snapshot->>'css') || $css$
.reference-field, .reference-number, .order-date { display: inline-block; text-align: center; }
.reference-field { min-width: 26mm; }
.reference-number { min-width: 20mm; }
.order-date { min-width: 32mm; }
.order-number { width: 21mm; text-align: center; overflow-wrap: break-word; }$css$,
        'fields', (seed.snapshot->'fields') || '[
            {"name":"certificate_date","label":"Дата справки","type":"date","example":"2026-12-18"},
            {"name":"certificate_number","label":"Номер справки","type":"text","maxLength":32,"example":"ТЕСТ-17"},
            {"name":"reference_number","label":"Номер входящего запроса","type":"text","maxLength":32,"example":"ТЕСТ-8"},
            {"name":"reference_date","label":"Дата входящего запроса","type":"date","example":"2026-12-16"},
            {"name":"order_number","label":"Номер приказа","type":"text","maxLength":32,"example":"ТЕСТ-42"},
            {"name":"order_date","label":"Дата приказа","type":"date","example":"2026-08-28"}
        ]'::jsonb
    );

    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    VALUES (seed.template_id, 2, next_draft, 'system:study-certificate-requisites');

    UPDATE document_templates
    SET draft = CASE WHEN draft = seed.snapshot THEN next_draft ELSE draft END, revision = revision + 1
    WHERE id = seed.template_id;
END;
$$;
-- +goose StatementEnd

-- +goose Down
-- Published snapshots are retained.
SELECT 1;
