-- +goose Up
-- Payroll numbers are opaque strings. One person can hold multiple posts
-- sharing the same number or have a different number for each post.
ALTER TABLE employees
    ADD COLUMN employee_number varchar(80),
    ADD COLUMN payroll_organization text,
    ADD COLUMN payroll_department text,
    ADD COLUMN payroll_position text,
    ADD CONSTRAINT employees_payroll_identity CHECK (
        employee_number IS NULL OR (
            btrim(employee_number) <> '' AND employee_number = btrim(employee_number)
            AND coalesce(btrim(payroll_organization),'') <> ''
            AND coalesce(btrim(payroll_department),'') <> ''
            AND coalesce(btrim(payroll_position),'') <> ''
            AND department > 0
        )
    );
CREATE INDEX employees_payroll_number ON employees(employee_number) WHERE employee_number IS NOT NULL;

-- +goose Down
ALTER TABLE employees DROP COLUMN employee_number, DROP COLUMN payroll_organization,
    DROP COLUMN payroll_department, DROP COLUMN payroll_position;
