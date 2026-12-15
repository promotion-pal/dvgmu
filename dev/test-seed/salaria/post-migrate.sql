BEGIN;
\set admin '00000000-0000-4000-8000-000000000005'
\set rector '00000000-0000-4000-8000-000000000007'
\set head '00000000-0000-4000-8000-000000000008'
\set accounting '00000000-0000-4000-8000-000000000010'

-- В общем стенде права выдаются сотрудникам MDM, а не отдельным логинам демо Salaria.
CREATE TEMP TABLE retired ON COMMIT DROP AS
SELECT id FROM profiles WHERE id IN ('00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000009');
DELETE FROM payroll_access_managers WHERE actor IN (SELECT id FROM retired);
DELETE FROM payroll_analytics_grants WHERE actor IN (SELECT id FROM retired) OR actor=:'head';
DELETE FROM grants WHERE actor IN (SELECT id FROM retired);
DELETE FROM profiles WHERE id IN (SELECT id FROM retired);

CREATE TEMP TABLE payload (data jsonb) ON COMMIT DROP;
\copy payload FROM '/fixtures/employees.json' WITH (FORMAT csv, QUOTE E'\x01', DELIMITER E'\x02')
CREATE TEMP TABLE staff ON COMMIT DROP AS
SELECT s.* FROM payload, jsonb_to_recordset(data) AS s(
    owner uuid, name text, person text, unit text, department text, category text
);
INSERT INTO profiles SELECT owner,name FROM staff ON CONFLICT (id) DO NOTHING;
INSERT INTO units(id,name) SELECT DISTINCT unit,department FROM staff ON CONFLICT (id) DO NOTHING;
INSERT INTO mappings SELECT person,'main',unit,owner FROM staff ON CONFLICT DO NOTHING;

CREATE TEMP TABLE monthly ON COMMIT DROP AS
SELECT s.*, to_char(month,'YYYY-MM') AS period FROM staff s
CROSS JOIN generate_series(date '2026-01-01', date '2026-11-01', interval '1 month') month;
INSERT INTO expected_payroll_periods SELECT DISTINCT unit,period FROM monthly ON CONFLICT DO NOTHING;
INSERT INTO expected_payroll_documents(unit,period,person,assignment,doc)
SELECT unit,period,person,'main',person||'-'||period FROM monthly ON CONFLICT DO NOTHING;
INSERT INTO payroll_assignment_categories(unit,period,person,assignment,owner,category)
SELECT unit,period,person,'main',owner,category FROM monthly ON CONFLICT DO NOTHING;

INSERT INTO grants(actor,permission,unit)
SELECT a.actor, a.permission, u.id FROM units u CROSS JOIN (VALUES
    (:'admin'::uuid,'monitor'), (:'admin'::uuid,'audit'), (:'admin'::uuid,'payslip_question'),
    (:'accounting'::uuid,'monitor'), (:'accounting'::uuid,'payslip_question')
) a(actor,permission) WHERE NOT u.example_only ON CONFLICT DO NOTHING;

INSERT INTO payroll_access_managers VALUES (:'admin') ON CONFLICT DO NOTHING;
INSERT INTO payroll_analytics_grants(actor,permission,unit)
SELECT :'admin'::uuid,1,NULL::text
UNION ALL SELECT :'head'::uuid,2,'it'
UNION ALL SELECT owner,2,unit FROM staff WHERE person='chair-17'
UNION ALL SELECT a.actor,a.permission,u.id FROM units u CROSS JOIN (VALUES
    (:'admin'::uuid,2), (:'admin'::uuid,3), (:'rector'::uuid,2)
) a(actor,permission) WHERE NOT u.example_only
ON CONFLICT DO NOTHING;
COMMIT;
