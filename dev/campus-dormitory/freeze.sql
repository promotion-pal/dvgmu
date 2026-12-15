BEGIN;
LOCK TABLE dormitory_registrations IN ACCESS EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION campus_read_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Запись на дежурство перенесена в кабинет портала';
END;
$$;
CREATE OR REPLACE TRIGGER campus_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
    ON dormitory_registrations FOR EACH STATEMENT EXECUTE FUNCTION campus_read_only();
ALTER TABLE dormitory_registrations ENABLE ALWAYS TRIGGER campus_read_only;
COMMIT;
