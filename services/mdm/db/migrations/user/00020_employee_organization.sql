-- +goose Up
CREATE TABLE employee_departments (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(160) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE employee_sectors (
    id BIGSERIAL PRIMARY KEY,
    department_id BIGINT NOT NULL REFERENCES employee_departments(id) ON DELETE CASCADE,
    name VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(department_id, name)
);
CREATE TABLE employee_positions (
    id BIGSERIAL PRIMARY KEY,
    sector_id BIGINT NOT NULL REFERENCES employee_sectors(id) ON DELETE CASCADE,
    name VARCHAR(500) NOT NULL,
    planned_workload NUMERIC(9,3) NOT NULL DEFAULT 0,
    vacant_workload NUMERIC(9,3) NOT NULL DEFAULT 0,
    filled_workload NUMERIC(9,3) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(sector_id, name)
);
CREATE TABLE employee_appointments (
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
CREATE UNIQUE INDEX employee_appointments_manual_unique
    ON employee_appointments(employee_id, position_id) WHERE source_row IS NULL;

-- Keep a compatibility position only when legacy employee profiles need migration.
INSERT INTO employee_departments(name) SELECT 'ИТ-отдел' WHERE EXISTS (SELECT 1 FROM employees);
INSERT INTO employee_sectors(department_id, name)
SELECT id, 'Общий сектор' FROM employee_departments WHERE name = 'ИТ-отдел' AND EXISTS (SELECT 1 FROM employees);
INSERT INTO employee_positions(sector_id, name)
SELECT s.id, 'Сотрудник' FROM employee_sectors s
JOIN employee_departments d ON d.id = s.department_id
WHERE d.name = 'ИТ-отдел' AND s.name = 'Общий сектор' AND EXISTS (SELECT 1 FROM employees);
INSERT INTO employee_positions(sector_id, name)
SELECT s.id, e.position FROM employees e
JOIN employee_sectors s ON s.name = 'Общий сектор'
JOIN employee_departments d ON d.id = s.department_id AND d.name = 'ИТ-отдел'
WHERE e.position <> '' AND NOT EXISTS (
    SELECT 1 FROM employee_positions p WHERE p.name = e.position AND p.sector_id = s.id
)
GROUP BY s.id, e.position;
INSERT INTO employee_appointments(employee_id, position_id)
SELECT e.id, COALESCE(p.id, fallback.id)
FROM employees e
LEFT JOIN employee_positions p ON p.name = NULLIF(e.position, '')
LEFT JOIN employee_sectors s ON s.id = p.sector_id
LEFT JOIN employee_departments d ON d.id = s.department_id AND d.name = 'ИТ-отдел'
LEFT JOIN employee_positions fallback ON fallback.name = 'Сотрудник'
LEFT JOIN employee_sectors fs ON fs.id = fallback.sector_id AND fs.name = 'Общий сектор'
LEFT JOIN employee_departments fd ON fd.id = fs.department_id AND fd.name = 'ИТ-отдел'
WHERE COALESCE(d.id, fd.id) IS NOT NULL;
ALTER TABLE employees DROP COLUMN department;
ALTER TABLE employees DROP COLUMN position;

-- +goose Down
ALTER TABLE employees ADD COLUMN department SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE employees ADD COLUMN position VARCHAR(255) NOT NULL DEFAULT '';
UPDATE employees e SET position = p.name
FROM employee_appointments a JOIN employee_positions p ON p.id = a.position_id
WHERE a.employee_id = e.id AND a.id = (SELECT min(a2.id) FROM employee_appointments a2 WHERE a2.employee_id = e.id);
DROP TABLE employee_appointments;
DROP TABLE employee_positions;
DROP TABLE employee_sectors;
DROP TABLE employee_departments;
