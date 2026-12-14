BEGIN;
CREATE TEMP TABLE profiles (data jsonb) ON COMMIT DROP;
COPY profiles FROM STDIN;
-- profiles
\.
DO $$
BEGIN
    IF EXISTS (SELECT FROM users WHERE username ~ '^student-[0-9]{3}-[0-9]+$' AND email = username || '@example.invalid') THEN
        RAISE EXCEPTION 'На стенде прежние коды групп. Для загрузки групп MDM нужна чистая база';
    END IF;
    IF EXISTS (
        SELECT FROM profiles JOIN users ON ad_object_id = (data->>'object_guid')::uuid OR username = data->>'login'
        WHERE ad_object_id IS DISTINCT FROM (data->>'object_guid')::uuid
           OR username IS DISTINCT FROM data->>'login' OR email IS DISTINCT FROM data->>'email'
    ) THEN
        RAISE EXCEPTION 'Идентификатор входа уже занят другим профилем';
    END IF;
    IF EXISTS (
        SELECT FROM profiles JOIN users ON ad_object_id = (data->>'object_guid')::uuid
        WHERE data->>'role' IN ('1', '3')
          AND (last_name, first_name, patronymic, birthday) IS DISTINCT FROM
              (data->>'last_name', data->>'first_name', data->>'patronymic', (data->>'birthday')::timestamp AT TIME ZONE 'UTC')
    ) THEN
        RAISE EXCEPTION 'На стенде другой состав студентов или преподавателей. Для загрузки общих CSV нужна чистая база';
    END IF;
END
$$;

CREATE TEMP TABLE newcomers ON COMMIT DROP AS
WITH added AS (
    INSERT INTO users (username, email, first_name, last_name, patronymic, birthday, ad_object_id, created_at, updated_at)
    SELECT data->>'login', data->>'email', data->>'first_name', data->>'last_name', data->>'patronymic',
           (data->>'birthday')::timestamp AT TIME ZONE 'UTC', (data->>'object_guid')::uuid, now(), now()
    FROM profiles WHERE NOT EXISTS (SELECT FROM users WHERE ad_object_id = (data->>'object_guid')::uuid)
    RETURNING id, ad_object_id
)
SELECT added.id, data FROM added JOIN profiles ON ad_object_id = (data->>'object_guid')::uuid;

INSERT INTO user_roles (user_id, role)
SELECT id, (data->>'role')::integer FROM newcomers;
INSERT INTO user_permissions (user_id, permission)
SELECT id, jsonb_array_elements_text(data->'permissions') FROM newcomers;
INSERT INTO employees (user_id, department, position, status, created_at, updated_at)
SELECT id, (data->>'department')::integer, (data->>'position')::integer, 1, now(), now()
FROM newcomers WHERE data ? 'department' AND NOT (data ? 'appointments');
INSERT INTO employees (user_id, department, position, status, source_key, created_at, updated_at)
SELECT id, a.department, a.position, a.status, a.source_key, now(), now()
FROM newcomers CROSS JOIN LATERAL jsonb_to_recordset(data->'appointments')
    AS a(department integer, position integer, status integer, source_key text);
INSERT INTO students (user_id, "group", record_book, status, education_form, created_at, updated_at)
SELECT id, data->>'group', data->>'book', 1, 1, now(), now() FROM newcomers WHERE data ? 'book';
-- MDM вычисляет курс по календарному году и двум цифрам года в номере зачётки.
UPDATE students s SET record_book = data->>'book', updated_at = now()
FROM profiles JOIN users u ON u.ad_object_id = (data->>'object_guid')::uuid
WHERE s.user_id = u.id AND s."group" = data->>'group' AND s.record_book <> data->>'book'
  AND s.record_book ~ '^10[0-9]{5}$' AND right(s.record_book, 3) = right(data->>'book', 3);
COMMIT;
