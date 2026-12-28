-- +goose Up
ALTER TABLE workload_items ADD COLUMN IF NOT EXISTS instructor_id text NOT NULL DEFAULT '';

-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid = 'workload_items'::regclass AND conname = 'workload_owner'
    ) THEN
        ALTER TABLE workload_items ADD CONSTRAINT workload_owner
            CHECK (department_id > 0 OR btrim(instructor_id) <> '') NOT VALID;
    END IF;
END;
$$;
-- +goose StatementEnd

-- +goose Down
SELECT 1;
