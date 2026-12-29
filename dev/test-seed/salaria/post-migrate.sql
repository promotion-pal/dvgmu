BEGIN;
\set staff2 '00000000-0000-4000-8000-000000000002'
\set audit '00000000-0000-4000-8000-000000000004'
\set rector '00000000-0000-4000-8000-000000000007'
\set head '00000000-0000-4000-8000-000000000008'
\set accounting '00000000-0000-4000-8000-000000000010'

-- В общем стенде права выдаются сотрудникам MDM, а не отдельным логинам демо Salaria.
CREATE TEMP TABLE retired ON COMMIT DROP AS
SELECT id FROM profiles WHERE id IN ('00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000009');
DELETE FROM payroll_access_managers WHERE actor IN (SELECT id FROM retired);
DELETE FROM payroll_analytics_grants WHERE actor IN (SELECT id FROM retired) OR actor IN (:'head', :'rector');
DELETE FROM grants WHERE actor IN (SELECT id FROM retired) OR actor IN (:'audit', :'accounting');
DELETE FROM profiles WHERE id IN (SELECT id FROM retired);

CREATE TEMP TABLE payload (data jsonb) ON COMMIT DROP;
\copy payload FROM '/fixtures/employees.json' WITH (FORMAT csv, QUOTE E'\x01', DELIMITER E'\x02')
CREATE TEMP TABLE staff ON COMMIT DROP AS
SELECT s.* FROM payload, jsonb_to_recordset(data) AS s(
    owner uuid, name text, person text, unit text, department text, category text, months integer, title text
);
INSERT INTO profiles SELECT owner,name FROM staff ON CONFLICT (id) DO NOTHING;
INSERT INTO units(id,name) SELECT DISTINCT unit,department FROM staff ON CONFLICT (id) DO NOTHING;
INSERT INTO mappings SELECT person,'main',unit,owner FROM staff ON CONFLICT DO NOTHING;

CREATE TEMP TABLE monthly ON COMMIT DROP AS
SELECT s.*, to_char(month,'YYYY-MM') AS period FROM staff s
CROSS JOIN LATERAL generate_series(date '2026-12-01' - make_interval(months => s.months),
    date '2026-11-01', interval '1 month') month;
INSERT INTO expected_payroll_periods SELECT DISTINCT unit,period FROM monthly ON CONFLICT DO NOTHING;
INSERT INTO expected_payroll_documents(unit,period,person,assignment,doc)
SELECT unit,period,person,'main',person||'-'||period FROM monthly ON CONFLICT DO NOTHING;
INSERT INTO payroll_assignment_categories(unit,period,person,assignment,owner,category)
SELECT unit,period,person,'main',owner,category FROM monthly ON CONFLICT DO NOTHING;

INSERT INTO payroll_access_managers(actor)
SELECT owner FROM staff WHERE person='admin' ON CONFLICT DO NOTHING;
INSERT INTO protected_access_managers(actor,scope)
SELECT owner,scope FROM staff CROSS JOIN unnest(ARRAY['monitor','audit','payslip_question','payslip_import']) AS scope
WHERE person='admin' ON CONFLICT DO NOTHING;
INSERT INTO protected_access_reviewers(actor,scope)
SELECT owner,scope FROM staff CROSS JOIN unnest(ARRAY['analytics','monitor','audit','payslip_question','payslip_import']) AS scope
WHERE person='admin-review' ON CONFLICT DO NOTHING;

SELECT array_agg(id) AS all_units FROM units WHERE NOT example_only \gset
WITH definitions(scope,name,people,permission,units,reason,expires_at) AS (VALUES
    ('payslip_import','Импорт бухгалтерии',ARRAY['accounting'],'payslip_import',:'all_units'::text[],NULL,NULL),
    ('monitor','Мониторинг обмена',ARRAY['admin','accounting'],'monitor',:'all_units'::text[],NULL,NULL::timestamptz),
    ('payslip_question','Ответы по расчётным листкам',ARRAY['admin','accounting'],'payslip_question',:'all_units'::text[],NULL,NULL),
    ('audit','Аудит всех подразделений',ARRAY['admin'],'audit',:'all_units'::text[],NULL,NULL),
    ('audit','Аудит кафедры сестринского дела',ARRAY['audit'],'audit',ARRAY['nursing'],NULL,NULL),
    ('analytics','Сводка университета',ARRAY['admin','rector'],'university_summary',ARRAY[NULL]::text[],NULL,NULL),
    ('analytics','Сводки всех подразделений',ARRAY['admin','rector'],'unit_summary',:'all_units'::text[],NULL,NULL),
    ('analytics','Детализация всех подразделений',ARRAY['admin'],'unit_detail',:'all_units'::text[],NULL,NULL),
    ('analytics','Сводка отдела ИТ-сопровождения',ARRAY['head'],'unit_summary',ARRAY['it'],NULL,NULL),
    ('analytics','Сводка кафедры сестринского дела',ARRAY['chair-17'],'unit_summary',ARRAY['nursing'],NULL,NULL),
    ('audit','Дополнительный аудит ИТ',ARRAY['audit'],'audit',ARRAY['it'],'Постоянный контроль ИТ-сопровождения главным бухгалтером',NULL),
    ('audit','Завершённая проверка ИТ',ARRAY['staff2'],'audit',ARRAY['it'],'Разовая сверка журнала обмена',now() - interval '1 day')
), created AS (
    INSERT INTO protected_access_groups(scope,name,individual,reason,expires_at)
    SELECT scope,name,reason IS NOT NULL,coalesce(reason,'Должностные обязанности. ' || name),expires_at
    FROM definitions d WHERE NOT EXISTS (
        SELECT FROM protected_access_groups g WHERE g.scope=d.scope AND g.name=d.name
    )
    AND (d.scope <> 'payslip_import' OR NOT EXISTS (
        SELECT FROM protected_access_events WHERE scope=d.scope
    ))
    ON CONFLICT DO NOTHING RETURNING id,name
), members AS (
    INSERT INTO protected_access_members(group_id,actor)
    SELECT c.id,s.owner FROM created c JOIN definitions d USING(name)
    JOIN (SELECT owner,person FROM staff UNION ALL SELECT :'staff2'::uuid,'staff2') s ON s.person = ANY(d.people)
)
INSERT INTO protected_access_rights(group_id,permission,unit)
SELECT id,permission,unnest(units) FROM created JOIN definitions USING(name);
COMMIT;
