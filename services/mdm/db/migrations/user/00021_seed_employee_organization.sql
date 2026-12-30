-- +goose Up
ALTER TABLE employee_positions ADD COLUMN IF NOT EXISTS planned_workload NUMERIC(9,3) NOT NULL DEFAULT 0;
ALTER TABLE employee_positions ADD COLUMN IF NOT EXISTS vacant_workload NUMERIC(9,3) NOT NULL DEFAULT 0;
ALTER TABLE employee_positions ADD COLUMN IF NOT EXISTS filled_workload NUMERIC(9,3) NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS employee_appointments (
    id BIGSERIAL PRIMARY KEY,
    employee_id BIGINT NOT NULL REFERENCES employees(id) ON UPDATE CASCADE ON DELETE CASCADE,
    position_id BIGINT NOT NULL REFERENCES employee_positions(id),
    workload NUMERIC(9,3) NOT NULL DEFAULT 0,
    employment_status VARCHAR(160) NOT NULL DEFAULT '',
    source_details VARCHAR(500) NOT NULL DEFAULT '',
    source_row INTEGER UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_appointments_manual_unique
    ON employee_appointments(employee_id, position_id) WHERE source_row IS NULL;
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'employees' AND column_name = 'position_id'
    ) THEN
        INSERT INTO employee_appointments(employee_id, position_id)
        SELECT e.id, e.position_id FROM employees e
        JOIN employee_positions p ON p.id = e.position_id
        ON CONFLICT DO NOTHING;
        ALTER TABLE employees DROP COLUMN position_id;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
SELECT 1;
