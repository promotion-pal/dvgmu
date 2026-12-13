BEGIN;
CREATE TEMP TABLE profiles (data jsonb) ON COMMIT DROP;
COPY profiles FROM STDIN;
-- profiles
\.
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM profiles JOIN users ON ad_object_id = (data->>'object_guid')::uuid
        WHERE username IS DISTINCT FROM data->>'login' OR email IS DISTINCT FROM data->>'email'
    ) THEN
        RAISE EXCEPTION 'Идентификатор входа уже занят другим профилем';
    END IF;
END
$$;

CREATE TEMP TABLE newcomers ON COMMIT DROP AS
WITH added AS (
    INSERT INTO users (username, email, first_name, last_name, patronymic, ad_object_id, created_at, updated_at)
    SELECT data->>'login', data->>'email', data->>'first_name', data->>'last_name', data->>'patronymic',
           (data->>'object_guid')::uuid, now(), now()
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
FROM newcomers WHERE data ? 'department';
INSERT INTO students (user_id, "group", record_book, status, education_form, created_at, updated_at)
SELECT id, data->>'group', data->>'book', 1, 1, now(), now() FROM newcomers WHERE data ? 'book';
-- MDM вычисляет курс по календарному году и двум цифрам года в номере зачётки.
UPDATE students s SET record_book = data->>'book', updated_at = now()
FROM profiles JOIN users u ON u.ad_object_id = (data->>'object_guid')::uuid
WHERE s.user_id = u.id AND s."group" = data->>'group' AND s.record_book <> data->>'book'
  AND s.record_book ~ '^10[0-9]{5}$' AND right(s.record_book, 3) = right(data->>'book', 3);
COMMIT;
