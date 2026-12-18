-- +goose Up
ALTER TABLE document_mdm_sources RENAME TO document_sources;
ALTER TABLE document_sources
    ADD COLUMN category TEXT NOT NULL DEFAULT 'МДМ',
    ADD COLUMN hint TEXT NOT NULL DEFAULT '',
    DROP CONSTRAINT document_mdm_sources_type_check,
    ADD CONSTRAINT document_sources_type_check CHECK (type IN ('text', 'multiline', 'date', 'number', 'any'));

CREATE VIEW document_mdm_sources AS SELECT key, label, type FROM document_sources WHERE category = 'МДМ';

INSERT INTO document_sources (category, key, label, type, hint) VALUES
    ('Система', 'system.date', 'Дата печати', 'date', 'По времени Хабаровска. При перепечатке дата обновляется.'),
    ('Система', 'system.time', 'Время печати', 'text', 'Часы и минуты по времени Хабаровска.'),
    ('Система', 'system.year', 'Календарный год', 'number', ''),
    ('Система', 'system.academic_year', 'Учебный год', 'text', 'С 1 сентября по 31 августа, например 2026/2027.'),
    ('Заказ', 'order.id', 'Номер заказа', 'text', 'Внутренний номер записи в журнале справок.'),
    ('Заказ', 'order.date', 'Дата заказа', 'date', ''),
    ('Заказ', 'order.copies', 'Количество экземпляров', 'number', ''),
    ('Заказ', 'order.delivery', 'Способ получения', 'text', ''),
    ('Заказ', 'order.author', 'Кто оформил заказ', 'text', ''),
    ('Заказ', 'order.task_number', 'Номер заявки', 'text', 'Появится после регистрации заявки. При оформлении за студента заявки нет.'),
    ('Заказ', 'order.faculty', 'Факультет при заказе', 'text', ''),
    ('Заказ', 'order.group', 'Группа при заказе', 'text', ''),
    ('Заказ', 'order.record_book', 'Зачётная книжка при заказе', 'text', ''),
    ('Сотрудник', 'employee.full_name', 'ФИО', 'text', 'Сотрудник, который сейчас формирует документ.'),
    ('Сотрудник', 'employee.last_name', 'Фамилия', 'text', ''),
    ('Сотрудник', 'employee.first_name', 'Имя', 'text', ''),
    ('Сотрудник', 'employee.patronymic', 'Отчество', 'text', ''),
    ('Сотрудник', 'employee.department', 'Подразделение', 'text', ''),
    ('Сотрудник', 'employee.position', 'Должность', 'text', ''),
    ('Реестр документов', 'registry.number', 'Номер справки', 'text', 'Отдельный сквозной номер. Сохраняется при перепечатке.'),
    ('Реестр документов', 'registry.date', 'Дата регистрации', 'date', 'Дата первого успешного формирования справки. Сохраняется при перепечатке.'),
    ('Вычисляемые', 'computed.full_name', 'ФИО студента', 'text', ''),
    ('Вычисляемые', 'computed.student_initials', 'Фамилия и инициалы студента', 'text', 'Например, Иванов И. И.'),
    ('Вычисляемые', 'computed.employee_initials', 'Фамилия и инициалы сотрудника', 'text', ''),
    ('Вычисляемые', 'computed.age', 'Возраст студента', 'number', 'Полных лет на дату печати.'),
    ('Услуга', 'service.name', 'Название услуги', 'text', ''),
    ('Услуга', 'service.code', 'Код услуги', 'text', ''),
    ('Услуга', 'service.description', 'Описание услуги', 'multiline', ''),
    ('Услуга', 'service.direction', 'Направление услуги', 'text', ''),
    ('Услуга', 'service.direction_code', 'Код направления', 'text', ''),
    ('Услуга', 'service.value', 'Значение для услуги', 'any', 'Задайте значение для каждой привязанной услуги. При печати оно выбирается автоматически.');

WITH original AS (
    SELECT v.template_id, v.version, v.snapshot
    FROM document_templates t
    JOIN document_versions v ON v.template_id = t.id AND v.snapshot = t.draft
    JOIN document_versions previous ON previous.template_id = t.id AND previous.version = v.version - 1
    WHERE v.created_by = 'system:study-sources' AND previous.created_by = 'system:study-certificate-requisites'
      AND NOT EXISTS (SELECT 1 FROM document_versions later WHERE later.template_id = t.id AND later.version > v.version)
    FOR UPDATE OF t
), published AS (
    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    SELECT template_id, version + 1, jsonb_set(snapshot, '{fields}', (
        SELECT jsonb_agg(CASE f.value->>'name'
            WHEN 'certificate_date' THEN f.value || '{"sourceKey":"registry.date","required":true}'::jsonb
            WHEN 'certificate_number' THEN f.value || '{"sourceKey":"registry.number","required":true}'::jsonb
            ELSE f.value END ORDER BY f.ordinality)
        FROM jsonb_array_elements(snapshot->'fields') WITH ORDINALITY f
    )), 'system:study-registry'
    FROM original
    RETURNING template_id, snapshot
)
UPDATE document_templates t SET draft = p.snapshot, revision = t.revision + 1
FROM published p WHERE t.id = p.template_id;

-- +goose Down
-- Published snapshots are retained.
DROP VIEW document_mdm_sources;
DELETE FROM document_sources WHERE category <> 'МДМ';
ALTER TABLE document_sources
    DROP COLUMN category,
    DROP COLUMN hint,
    DROP CONSTRAINT document_sources_type_check,
    ADD CONSTRAINT document_mdm_sources_type_check CHECK (type IN ('text', 'date', 'number'));
ALTER TABLE document_sources RENAME TO document_mdm_sources;
