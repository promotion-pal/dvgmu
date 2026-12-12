BEGIN;

CREATE TEMP TABLE group_names ON COMMIT DROP AS
SELECT format('ДЕМО-%s%s-ЛД', course, lpad(number::text, 2, '0')) AS old_name,
       format('%s%s-ЛД', course, lpad(number::text, 2, '0')) AS new_name
FROM generate_series(1, 6) course CROSS JOIN generate_series(1, 14) number
UNION ALL VALUES ('ДЕМО-101', '115-ЛД'), ('ДЕМО-102', '116-ЛД');

CREATE TEMP TABLE account_addresses (old_email text, new_email text) ON COMMIT DROP;
INSERT INTO account_addresses VALUES
    ('demo-biochemistry@fesmu.local', 'a.belyaev@fesmu.local'),
    ('demo-student-1@fesmu.local', 'p.andreeva@fesmu.local'),
    ('demo-student-2@fesmu.local', 'e.smirnov@fesmu.local'),
    ('demo-scheduler@fesmu.local', 'n.mikhailova@fesmu.local'),
    ('demo-instructor-2@fesmu.local', 'i.orlova@fesmu.local'),
    ('demo-student-3@fesmu.local', 's.vasilieva@fesmu.local');

CREATE TEMP TABLE renamed_students ON COMMIT DROP AS
SELECT s.id, g.new_name
FROM students s
JOIN group_names g ON s."group" = g.old_name
JOIN users u ON u.id = s.user_id
WHERE u.email LIKE 'schedula-student-%@example.invalid'
    OR EXISTS (SELECT FROM account_addresses a WHERE u.email IN (a.old_email, a.new_email));

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM students s JOIN renamed_students r ON s."group" = r.new_name
        JOIN users u ON u.id = s.user_id
        WHERE u.email NOT LIKE 'schedula-student-%@example.invalid'
            AND NOT EXISTS (SELECT FROM account_addresses a WHERE u.email IN (a.old_email, a.new_email))
    ) THEN
        RAISE EXCEPTION 'Коды учебных групп уже заняты';
    END IF;
END
$$;

UPDATE students s SET "group" = r.new_name, updated_at = now()
FROM renamed_students r WHERE r.id = s.id;

UPDATE users u SET email = a.new_email, updated_at = now()
FROM account_addresses a WHERE u.email = a.old_email;
COMMIT;
