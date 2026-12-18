-- +goose Up
ALTER TABLE room_versions ADD COLUMN profile jsonb;

UPDATE room_versions SET profile = details->'profile', details = details - 'profile'
WHERE details ? 'profile';
UPDATE room_current SET details = details - 'profile' WHERE details ? 'profile';

-- +goose StatementBegin
CREATE FUNCTION separate_room_profile() RETURNS trigger AS $$
BEGIN
    IF NEW.details ? 'profile' THEN
        NEW.profile := NEW.details->'profile';
        NEW.details := NEW.details - 'profile';
    ELSE
        SELECT profile INTO NEW.profile FROM room_versions
        WHERE room_id = NEW.room_id ORDER BY revision DESC LIMIT 1;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER room_profile_before_insert BEFORE INSERT ON room_versions
    FOR EACH ROW EXECUTE FUNCTION separate_room_profile();

-- +goose Down
LOCK TABLE room_versions IN ACCESS EXCLUSIVE MODE;
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM room_versions WHERE profile IS NOT NULL) THEN
        RAISE EXCEPTION 'Есть ревизии с профилями помещений. Откатите приложение с сохранением миграции 00010.';
    END IF;
END;
$$;
-- +goose StatementEnd

DROP TRIGGER room_profile_before_insert ON room_versions;
DROP FUNCTION separate_room_profile();
ALTER TABLE room_versions DROP COLUMN profile;
