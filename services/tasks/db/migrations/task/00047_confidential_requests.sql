-- +goose Up
ALTER TABLE services ADD COLUMN confidential boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN confidential boolean NOT NULL DEFAULT false;

-- +goose Down
-- Do not silently expose protected requests on rollback.
-- +goose StatementBegin
DO $$
BEGIN
 IF EXISTS (SELECT FROM tasks WHERE confidential) OR EXISTS (SELECT FROM services WHERE confidential) THEN
   RAISE EXCEPTION 'Cannot remove confidentiality protection while it is in use';
 END IF;
END $$;
-- +goose StatementEnd
ALTER TABLE tasks DROP COLUMN confidential;
ALTER TABLE services DROP COLUMN confidential;
