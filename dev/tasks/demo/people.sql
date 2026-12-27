-- UUID совпадают с правами и ограничениями этапов в catalog.sql.
BEGIN;
SELECT pg_advisory_xact_lock(19300);
SELECT to_regclass('public.tasks_demo_initialized') IS NULL AS first_run \gset
\if :first_run
DO $$ BEGIN
  IF EXISTS (SELECT FROM users) THEN
    RAISE EXCEPTION 'Демо требует пустую базу пользователей';
  END IF;
END $$;
CREATE TABLE tasks_demo_initialized (created_at timestamptz DEFAULT now());
INSERT INTO users(uuid, ad_object_id, email, first_name, last_name) VALUES
  ('00000000-0000-4000-8000-000000000001', '11111111-1111-1111-1111-111111111111', 'admin@fesmu.local', 'Иван', 'Админов'),
  ('00000000-0000-4000-8000-000000000002', '22222222-2222-2222-2222-222222222222', 'staff@fesmu.local', 'Пётр', 'Сотрудников'),
  ('00000000-0000-4000-8000-000000000003', 'ac6935b0-768c-4174-8222-7c5e19a34111', 'chair@fesmu.local', 'Анна', 'Кафедрова'),
  ('00000000-0000-4000-8000-000000000004', 'ac6935b0-768c-4174-8222-7c5e19a34222', 'dean@fesmu.local', 'Ольга', 'Деканова'),
  ('00000000-0000-4000-8000-000000000005', 'ac6935b0-768c-4174-8222-7c5e19a34333', 'finance@fesmu.local', 'Мария', 'Бухгалтерова'),
  ('00000000-0000-4000-8000-000000000006', '20261201-0000-4000-8000-00000000000b', 'p.andreeva@fesmu.local', 'Полина', 'Андреева');

INSERT INTO user_roles(user_id,role)
SELECT id, CASE email WHEN 'admin@fesmu.local' THEN 4 WHEN 'p.andreeva@fesmu.local' THEN 1 ELSE 2 END
FROM users WHERE uuid::text LIKE '00000000-0000-4000-8000-%';
INSERT INTO employees(user_id,department,position,status,source_key,created_at,updated_at)
SELECT id,64,66,1,'tasks-demo:dean',now(),now() FROM users WHERE email='dean@fesmu.local';
INSERT INTO user_permissions(user_id,permission)
SELECT id,'certificate.post' FROM users WHERE email='dean@fesmu.local';
INSERT INTO students(user_id,"group",record_book,status,education_form)
SELECT id,'115-ЛД','1026981',1,1 FROM users WHERE email='p.andreeva@fesmu.local';
INSERT INTO tasks_demo_initialized DEFAULT VALUES;
\endif
COMMIT;
