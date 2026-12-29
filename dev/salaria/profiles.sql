BEGIN;
INSERT INTO users(uuid,ad_object_id,username,last_name,first_name,email,created_at,updated_at) VALUES
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','staff','Соколова','Анна','staff@fesmu.local',now(),now()),
('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002','staff2','Орлов','Илья','staff2@fesmu.local',now(),now()),
('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000003','monitor','Миронова','Вера','monitor@fesmu.local',now(),now()),
('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000004','audit','Романов','Олег','audit@fesmu.local',now(),now()),
('00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000005','admin','Админов','Иван','admin@fesmu.local',now(),now()),
('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000010','accounting','Кузнецова','Ирина','accounting@fesmu.local',now(),now())
ON CONFLICT (uuid) DO NOTHING;

-- Release the two login names reused by the new fixtures. Historic MDM rows retain their IDs.
UPDATE users SET username='retired-'||username, email='retired-'||email
WHERE (uuid,username,email) IN (
    ('00000000-0000-4000-8000-000000000006','rector','rector@fesmu.local'),
    ('00000000-0000-4000-8000-000000000007','head','head@fesmu.local')
);
CREATE TEMP TABLE payroll_fixture_users ON COMMIT DROP AS
SELECT ('00000000-0000-4000-8000-' || lpad((f.number + :payroll_offset)::text,12,'0'))::uuid AS uuid,
       ('00000000-0000-4000-8000-' || lpad((f.number + 10)::text,12,'0'))::uuid AS ad_object_id,
       f.username, f.last_name, f.first_name, f.username || '@fesmu.local' AS email
FROM (VALUES (6,'payroll-manager','Волкова','Мария'),(7,'rector','Громов','Алексей'),
             (8,'head','Лебедева','Вера'),(9,'head-it','Смирнов','Павел')) AS f(number,username,last_name,first_name);
INSERT INTO users(uuid,ad_object_id,username,last_name,first_name,email,created_at,updated_at)
SELECT uuid,ad_object_id,username,last_name,first_name,email,now(),now() FROM payroll_fixture_users
ON CONFLICT (uuid) DO UPDATE SET ad_object_id=excluded.ad_object_id
WHERE users.username=excluded.username AND users.ad_object_id=users.uuid;
INSERT INTO user_roles(user_id,role)
SELECT u.id, CASE WHEN u.username IN ('admin','payroll-manager') THEN 4 ELSE 2 END
FROM users u
WHERE u.uuid IN (SELECT uuid FROM payroll_fixture_users)
   OR u.uuid BETWEEN '00000000-0000-4000-8000-000000000001' AND '00000000-0000-4000-8000-000000000005'
   OR u.uuid='00000000-0000-4000-8000-000000000010'
ON CONFLICT DO NOTHING;
-- This stand has no HR service. Give the synthetic roster MDM assignments
-- including the two posts of the staff login, both numbered 00001.
CREATE TEMP TABLE extra_staff (owner uuid,name text,person text,unit text) ON COMMIT DROP;
\copy extra_staff FROM '/fixtures/staff.csv' WITH (FORMAT CSV)
INSERT INTO users(uuid,username,last_name,first_name,email,created_at,updated_at)
SELECT owner,person,split_part(name,' ',1),split_part(name,' ',2),person||'@fesmu.local',now(),now()
FROM extra_staff ON CONFLICT(uuid) DO NOTHING;
INSERT INTO user_roles(user_id,role)
SELECT u.id,2 FROM users u JOIN extra_staff f ON f.owner=u.uuid ON CONFLICT DO NOTHING;

CREATE TEMP TABLE staff_posts (
 number text,person text,assignment text,unit text,department text,job text
) ON COMMIT DROP;
\copy staff_posts FROM '/fixtures/directory.csv' WITH (FORMAT CSV)
INSERT INTO employees(user_id,department,position,status,source_key,employee_number,
                      payroll_organization,payroll_department,payroll_position,created_at,updated_at)
SELECT u.id,CASE p.unit WHEN 'nursing' THEN 17 WHEN 'it' THEN 70 END,
 CASE p.job WHEN 'Оператор ЭВМ' THEN 126 WHEN 'Ассистент' THEN 7 WHEN 'Инженер' THEN 94 ELSE 0 END,
 1,'demo:'||p.person||':'||p.assignment,p.number,'ФГБОУ ВО ДВГМУ Минздрава России',p.department,p.job,now(),now()
FROM staff_posts p JOIN users u ON u.username=CASE p.person
 WHEN 'person-a' THEN 'staff' WHEN 'person-b' THEN 'staff2' ELSE p.person END
ON CONFLICT(source_key) WHERE source_key IS NOT NULL DO NOTHING;
-- Fictional assignment for the documented single-block Excel example.
-- Only this isolated stand provisions it. The importer never creates MDM users.
INSERT INTO users(uuid,username,last_name,first_name,patronymic,email,created_at,updated_at)
VALUES ('fe100000-0000-4000-8000-000000090001','sample-only','Иванов','Иван','Иванович','sample-only@fesmu.local',now(),now())
ON CONFLICT(uuid) DO NOTHING;
INSERT INTO user_roles(user_id,role)
SELECT id,2 FROM users WHERE uuid='fe100000-0000-4000-8000-000000090001' ON CONFLICT DO NOTHING;
INSERT INTO employees(user_id,department,position,status,source_key,employee_number,
                      payroll_organization,payroll_department,payroll_position,created_at,updated_at)
SELECT id,70,0,1,'demo:90001','90001','ФГБОУ ВО УЧЕБНЫЙ УНИВЕРСИТЕТ',
       'отдел информационных технологий','специалист по сопровождению информационных систем',now(),now()
FROM users WHERE uuid='fe100000-0000-4000-8000-000000090001'
ON CONFLICT(source_key) WHERE source_key IS NOT NULL DO NOTHING;
COMMIT;
