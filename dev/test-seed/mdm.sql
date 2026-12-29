BEGIN;
CREATE TEMP TABLE payload (data jsonb) ON COMMIT DROP;
\copy payload FROM stdin
__PAYLOAD__
\.
CREATE TEMP TABLE people ON COMMIT DROP AS
SELECT p.* FROM payload, jsonb_to_recordset(data->'users') AS p(
    login text, uuid uuid, object_guid uuid, first_name text, last_name text, patronymic text,
    email text, title text, birthday date, roles integer[], permissions text[], "permissionGroups" text[],
    department integer, department_title text, position integer, "group" text, book text, education integer, dormitory boolean
);
INSERT INTO users(uuid, ad_object_id, username, first_name, last_name, patronymic, email, position, birthday, created_at, updated_at)
SELECT uuid, object_guid, login, first_name, last_name, patronymic, email, coalesce(title,''), birthday, now(), now()
FROM people ORDER BY login;

INSERT INTO user_roles(user_id, role)
SELECT u.id, unnest(p.roles) FROM people p JOIN users u USING (uuid);
INSERT INTO user_permissions(user_id, permission)
SELECT u.id, unnest(p.permissions) FROM people p JOIN users u USING (uuid);

WITH definitions AS (
    SELECT g.* FROM payload, jsonb_to_recordset(data->'groups') AS g(name text, description text, permissions text[])
), created AS (
    INSERT INTO user_permission_groups(name, description)
    SELECT name, description FROM definitions WHERE description IS NOT NULL
    RETURNING id, name
)
INSERT INTO user_permission_group_permissions(group_id, permission)
SELECT id, unnest(permissions) FROM created JOIN definitions USING (name);

INSERT INTO user_permission_group_users(user_id, group_id)
SELECT u.id, g.id FROM people p JOIN users u USING (uuid)
CROSS JOIN unnest(p."permissionGroups") AS membership(name)
LEFT JOIN user_permission_groups g ON g.name = membership.name;

INSERT INTO employees(user_id, department, position, status, source_key, employee_number,
    payroll_organization, payroll_department, payroll_position, created_at, updated_at)
SELECT u.id, p.department, p.position, 1, 'test:' || p.login,
    CASE p.login WHEN 'staff' THEN '00001' WHEN 'staff2' THEN '00002' ELSE p.login END,
    'ФГБОУ ВО ДВГМУ Минздрава России',p.department_title,p.title,now(),now()
FROM people p JOIN users u USING (uuid) WHERE department IS NOT NULL;
INSERT INTO students(user_id, "group", record_book, status, education_form, needs_dormitory, created_at, updated_at)
SELECT u.id, p."group", book, 1, education, dormitory, now(), now()
FROM people p JOIN users u USING (uuid) WHERE book IS NOT NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM people p LEFT JOIN users u USING (uuid)
        LEFT JOIN employees e ON e.user_id=u.id LEFT JOIN students s ON s.user_id=u.id
        WHERE u.ad_object_id IS DISTINCT FROM p.object_guid OR u.status <> 1
           OR e.department IS DISTINCT FROM p.department OR s.record_book IS DISTINCT FROM p.book
           OR NOT EXISTS (SELECT FROM user_roles r WHERE r.user_id=u.id)
    ) THEN RAISE EXCEPTION 'Не все профили связаны с MDM'; END IF;
END $$;
INSERT INTO employees(user_id, department, position, status, source_key, employee_number,
    payroll_organization, payroll_department, payroll_position, created_at, updated_at)
SELECT id,17,7,1,'test:staff:nursing','00001','ФГБОУ ВО ДВГМУ Минздрава России',
    'Кафедра сестринского дела с курсом социальных дисциплин','Ассистент',now(),now() FROM users WHERE username='staff';
COMMIT;
