BEGIN;
LOCK TABLE students IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE plan_roster ON COMMIT DROP AS
SELECT g.code,
    format('schedula-plan-student-%s-%s%s-%s@example.invalid', g.faculty, g.course, lpad(g.number::text, 2, '0'), n) AS email,
    format('%s%s%s', g.faculty, 27 - g.course, 700 + (g.number - 1) * :group_size + n) AS record_book,
    n
FROM jsonb_to_recordset(:'groups'::jsonb) AS g(code text, faculty integer, course integer, number integer)
CROSS JOIN generate_series(1, :group_size) AS n
WHERE NOT EXISTS (
    SELECT FROM students s
    WHERE lower(btrim(s."group")) = lower(g.code) AND s.status IN (0, 1, 4, 6)
);

DO $$
BEGIN
    IF EXISTS (SELECT FROM plan_roster r JOIN students s ON btrim(s.record_book) = r.record_book) THEN
        RAISE EXCEPTION 'Номера зачётных книжек для демосоставов уже заняты';
    END IF;
END
$$;

INSERT INTO users (email, first_name, last_name, created_at, updated_at)
SELECT email, 'Студент ' || n, 'Демо · ' || code, now(), now()
FROM plan_roster;

INSERT INTO user_roles (user_id, role)
SELECT u.id, 1 FROM plan_roster r JOIN users u USING (email);

INSERT INTO students (user_id, "group", record_book, status, education_form, created_at, updated_at)
SELECT u.id, r.code, r.record_book, 1, 1, now(), now()
FROM plan_roster r JOIN users u USING (email);

SELECT 'Добавлено демозачислений: ' || count(*) FROM plan_roster;
COMMIT;
