BEGIN;

CREATE TEMP TABLE profiles ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(:'users'::jsonb)
    AS account(login text, email text, first_name text, last_name text, object_guid uuid);

INSERT INTO users (username, email, first_name, last_name, ad_object_id, created_at, updated_at)
SELECT login, email, first_name, last_name, object_guid, now(), now()
FROM profiles
ON CONFLICT (ad_object_id) DO NOTHING;

CREATE TEMP TABLE accounts ON COMMIT DROP AS
SELECT users.id AS user_id, profiles.login
FROM profiles JOIN users ON users.ad_object_id = profiles.object_guid AND users.username = profiles.login;

INSERT INTO user_roles (user_id, role)
SELECT user_id, CASE login WHEN 'student' THEN 1 WHEN 'teacher' THEN 3 ELSE 2 END
FROM accounts
ON CONFLICT DO NOTHING;

INSERT INTO user_permission_group_users (user_id, group_id)
SELECT user_id, g.id
FROM accounts JOIN (VALUES
    ('teacher', 'Преподаватель текущего контроля'),
    ('testing', 'Отдел тестирования')
) AS grants(login, name) USING (login)
JOIN user_permission_groups g USING (name)
ON CONFLICT DO NOTHING;

INSERT INTO user_permissions (user_id, permission)
SELECT user_id, permission
FROM accounts JOIN (VALUES
    ('student', 'dormitory.register'),
    ('approval', 'test.results_approve'),
    ('dean', 'deanery.fetch'),
    ('warden', 'dormitory.view'),
    ('warden', 'dormitory.manage'),
    ('warden', 'dormitory.edit'),
    ('warden', 'dormitory.generate_docs'),
    ('clinic', 'clinic.content_manage')
) AS grants(login, permission) USING (login)
ON CONFLICT DO NOTHING;

INSERT INTO employees (user_id, department, position, status, created_at, updated_at)
SELECT user_id, department, 1, 1, now(), now()
FROM accounts JOIN (VALUES ('teacher', 35), ('testing', 48), ('dean', 64)) AS jobs(login, department) USING (login)
WHERE NOT EXISTS (SELECT FROM employees e WHERE e.user_id = accounts.user_id AND e.department = jobs.department);

INSERT INTO students (user_id, "group", record_book, status, education_form, created_at, updated_at)
SELECT user_id, code, book, 1, 1, now(), now()
FROM accounts CROSS JOIN (VALUES ('10101', '1026998'), ('20309', '2024998')) AS enrollment(code, book)
WHERE login = 'student'
ON CONFLICT DO NOTHING;

COMMIT;
