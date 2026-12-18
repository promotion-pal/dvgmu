-- +goose Up
CREATE TABLE document_mdm_sources (
    key TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'date', 'number'))
);

INSERT INTO document_mdm_sources (key, label, type) VALUES
    ('last_name', 'Фамилия', 'text'),
    ('first_name', 'Имя', 'text'),
    ('patronymic', 'Отчество', 'text'),
    ('birthday', 'Дата рождения', 'date'),
    ('student.group', 'Группа', 'text'),
    ('student.record_book', 'Номер зачётной книжки', 'text'),
    ('student.faculty', 'Факультет', 'text'),
    ('student.admission_year', 'Год поступления', 'number'),
    ('course', 'Курс', 'number'),
    ('attendanceForm', 'Форма обучения', 'text'),
    ('attendanceFormAccusative', 'Форма обучения в винительном падеже', 'text'),
    ('specialty', 'Код и наименование специальности', 'text'),
    ('startDate', 'Начало обучения', 'date'),
    ('endDate', 'Окончание обучения', 'date'),
    ('normativeTerm', 'Нормативный срок', 'text'),
    ('fundingSource', 'Источник финансирования', 'text'),
    ('signature', 'Должность подписанта', 'text'),
    ('dean', 'Имя подписанта', 'text');

-- +goose StatementBegin
CREATE FUNCTION bind_study_sources(doc JSONB) RETURNS JSONB LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_set(doc, '{fields}', jsonb_agg(
        CASE WHEN s.key IS NULL OR f.value ? 'mdmKey' THEN f.value
             ELSE f.value || jsonb_build_object('mdmKey', s.key) END
        ORDER BY f.ordinality)), doc)
    FROM jsonb_array_elements(doc->'fields') WITH ORDINALITY f
    LEFT JOIN document_mdm_sources s ON s.key = f.value->>'name'
        AND f.value->>'type' IN ('text', 'multiline', s.type);
$$;
-- +goose StatementEnd

WITH targets AS (
    SELECT template_id FROM document_versions WHERE created_by = 'system:study-certificate'
    UNION
    SELECT b.template_id FROM service_document_templates b
    JOIN certificate_services c USING (service_id) WHERE c.type_id = 6
), latest AS (
    SELECT DISTINCT ON (template_id) template_id, version, snapshot
    FROM document_versions JOIN targets USING (template_id)
    ORDER BY template_id, version DESC
), published AS (
    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    SELECT template_id, version + 1, bind_study_sources(snapshot), 'system:study-sources'
    FROM latest WHERE snapshot <> bind_study_sources(snapshot)
)
UPDATE document_templates SET draft = bind_study_sources(draft), revision = revision + 1
WHERE id IN (SELECT template_id FROM targets);

DROP FUNCTION bind_study_sources(JSONB);

-- +goose Down
DROP TABLE document_mdm_sources;
