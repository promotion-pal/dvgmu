-- +goose Up
-- Both campus and certificates previously used version 20261215130000.
-- +goose StatementBegin
DO $migration$
BEGIN
    IF to_regclass('campus_duty_settings') IS NOT NULL THEN
        RETURN;
    END IF;
CREATE TABLE campus_duty_settings (
    building integer PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false
);
INSERT INTO campus_duty_settings(building) VALUES (2);

ALTER TABLE dormitory_registrations
    ADD COLUMN room integer,
    ADD COLUMN by_admin boolean NOT NULL DEFAULT false;

UPDATE dormitory_registrations AS d
SET room = r.room::integer
FROM campus_residences AS r
WHERE d.duty_date >= (now() AT TIME ZONE 'Asia/Vladivostok')::date
  AND d.user_id = r.user_id AND d.building = r.building AND d.floor = r.room::integer / 100;

    IF EXISTS (SELECT 1 FROM dormitory_registrations WHERE room IS NULL
               AND duty_date >= (now() AT TIME ZONE 'Asia/Vladivostok')::date) THEN
        RAISE EXCEPTION 'Сверьте заселение и этаж для дежурств без подтверждённой комнаты';
    END IF;
    IF EXISTS (
        SELECT 1 FROM dormitory_registrations WHERE building = 2
        GROUP BY user_id, date_trunc('month', duty_date::timestamp) HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Сверьте повторные дежурства за месяц в общежитии №2 перед переносом';
    END IF;

ALTER TABLE dormitory_registrations
    ADD CONSTRAINT campus_duty_room_required CHECK (room IS NOT NULL) NOT VALID,
    ADD CONSTRAINT campus_duty_address CHECK (building IN (2,3,4) AND room BETWEEN 100 AND 5099 AND floor = room / 100);
CREATE UNIQUE INDEX uq_dorm_reg_user_month
    ON dormitory_registrations (user_id, date_trunc('month', duty_date::timestamp))
    WHERE building = 2 AND NOT by_admin;
DROP TRIGGER campus_duty_slot ON dormitory_registrations;

END;
$migration$;
-- +goose StatementEnd

-- +goose Down
CREATE TRIGGER campus_duty_slot BEFORE INSERT OR UPDATE OF duty_date ON dormitory_registrations
    FOR EACH ROW EXECUTE FUNCTION campus_duty_floor();
DROP INDEX uq_dorm_reg_user_month;
ALTER TABLE dormitory_registrations
    DROP CONSTRAINT campus_duty_room_required,
    DROP CONSTRAINT campus_duty_address,
    DROP COLUMN by_admin,
    DROP COLUMN room;
DROP TABLE campus_duty_settings;
