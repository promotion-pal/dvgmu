-- +goose Up
INSERT INTO statuses(code, name, terminal)
SELECT 'certificate-signature', 'Ожидает подписи', false
WHERE NOT EXISTS (SELECT FROM statuses WHERE code = 'certificate-signature');

-- Reuse the canonical publications from 00052–00062 and the faculty routes from 00043.
WITH originals(old_code, code, old_name, author) AS (
    VALUES ('certificate-6', 'study-certificate', 'Об обучении', 'system:study-certificate'),
           ('certificate-7', 'enrollment-certificate', 'О зачислении', 'system:enrollment-certificate')
), catalog AS (
    SELECT s.id, s.direction_id, o.*, v.template_id, v.snapshot->>'title' AS title
    FROM originals o
    JOIN document_versions v ON v.created_by = o.author AND v.version = 1
    JOIN services s ON s.code IN (o.old_code, o.code) AND s.certificate_journal
    JOIN directions d ON d.id = s.direction_id AND d.code = 'fesmu-certificates'
), renamed AS (
    UPDATE services s
    SET code = c.code, name = CASE WHEN s.name = c.old_name THEN c.title ELSE s.name END
    FROM catalog c
    WHERE s.id = c.id AND s.code = c.old_code
      AND NOT EXISTS (SELECT FROM services other WHERE other.direction_id = c.direction_id AND other.code = c.code)
)
INSERT INTO service_document_templates(service_id, template_id, draft, published)
SELECT id, template_id, true, true FROM catalog
ON CONFLICT (service_id) DO NOTHING;

-- +goose Down
-- Preserve published versions and bindings.
SELECT 1;
