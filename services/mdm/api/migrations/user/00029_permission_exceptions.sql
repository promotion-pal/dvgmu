-- +goose Up
ALTER TABLE user_permissions
    ADD COLUMN reason varchar(500) NOT NULL DEFAULT '',
    ADD COLUMN granted_by uuid,
    ADD COLUMN expires_at timestamptz;

-- +goose Down
-- Откат не должен превращать временные назначения в бессрочные.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM user_permissions WHERE expires_at IS NOT NULL OR granted_by IS NOT NULL OR reason <> '') THEN
        RAISE EXCEPTION 'Перед откатом проверьте индивидуальные назначения с основаниями или сроками';
    END IF;
END $$;
-- +goose StatementEnd
ALTER TABLE user_permissions
    DROP COLUMN expires_at,
    DROP COLUMN granted_by,
    DROP COLUMN reason;
