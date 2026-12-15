BEGIN;
LOCK TABLE campus_duty_settings, campus_residences, dormitory_registrations IN SHARE ROW EXCLUSIVE MODE;
SELECT :'mode' = 'transfer' AS writing, :'mode' = 'enable' AS enabling \gset
CREATE TEMP TABLE residents (user_id bigint PRIMARY KEY, room integer NOT NULL);
COPY residents FROM STDIN;
__RESIDENTS__\.
CREATE TEMP TABLE duties (
    user_id bigint REFERENCES residents, duty_date date NOT NULL, by_admin boolean NOT NULL,
    created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, PRIMARY KEY(user_id, duty_date)
);
COPY duties FROM STDIN;
__DUTIES__\.
CREATE TEMP VIEW incoming AS
    SELECT user_id, room, room/100 AS floor, duty_date, by_admin, created_at, updated_at
    FROM duties JOIN residents USING (user_id);
CREATE TEMP VIEW current_duties AS
    SELECT user_id, room, floor, duty_date, by_admin, created_at, updated_at
    FROM dormitory_registrations WHERE building=2 AND duty_date >= :'start'::date;
CREATE TEMP VIEW current_residents AS
    SELECT user_id, room::integer AS room FROM campus_residences WHERE building=2;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM campus_duty_settings WHERE building=2 AND NOT enabled) THEN
        RAISE EXCEPTION 'Для переноса запись в Campus №2 должна быть выключена';
    END IF;
    IF EXISTS (SELECT FROM incoming GROUP BY floor, duty_date HAVING count(*)>1)
        OR EXISTS (SELECT FROM incoming WHERE NOT by_admin
                   GROUP BY user_id, date_trunc('month', duty_date::timestamp) HAVING count(*)>1) THEN
        RAISE EXCEPTION 'Конфликт этажа или месячного лимита';
    END IF;
    IF EXISTS (SELECT * FROM current_residents EXCEPT SELECT * FROM residents)
        OR EXISTS (SELECT FROM campus_residences JOIN residents USING (user_id) WHERE building<>2)
        OR EXISTS (SELECT * FROM current_duties EXCEPT SELECT * FROM incoming)
        OR EXISTS (SELECT FROM dormitory_registrations JOIN duties USING (user_id, duty_date) WHERE building<>2)
        OR EXISTS (SELECT FROM dormitory_registrations d JOIN duties i USING (user_id)
                   WHERE d.building=2 AND NOT d.by_admin AND NOT i.by_admin AND d.duty_date<>i.duty_date
                     AND date_trunc('month',d.duty_date::timestamp)=date_trunc('month',i.duty_date::timestamp)) THEN
        RAISE EXCEPTION 'Данные Campus расходятся с переносом';
    END IF;
END;
$$;
\if :writing
INSERT INTO campus_residences(user_id, building, room)
SELECT user_id, 2, room::text FROM (SELECT * FROM residents EXCEPT SELECT * FROM current_residents) missing;
INSERT INTO dormitory_registrations(user_id, building, room, floor, duty_date, by_admin, created_at, updated_at)
SELECT user_id, 2, room, floor, duty_date, by_admin, created_at, updated_at
FROM (SELECT * FROM incoming EXCEPT SELECT * FROM current_duties) missing;
\endif
\if :enabling
DO $$
BEGIN
    IF EXISTS (SELECT * FROM residents EXCEPT SELECT * FROM current_residents)
        OR EXISTS (SELECT * FROM incoming EXCEPT SELECT * FROM current_duties) THEN
        RAISE EXCEPTION 'Перенос не завершён';
    END IF;
END;
$$;
UPDATE campus_duty_settings SET enabled=true WHERE building=2;
\endif
COMMIT;
