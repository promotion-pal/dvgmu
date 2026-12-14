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
COMMIT;
