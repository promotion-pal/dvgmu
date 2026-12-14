-- +goose Up
CREATE TABLE plx_departments (
    source_key text PRIMARY KEY,
    number varchar(64) NOT NULL,
    abbreviation varchar(128) NOT NULL,
    name varchar(512) NOT NULL CHECK (btrim(name) <> ''),
    department_id integer NOT NULL CHECK (department_id > 0),
    revision serial NOT NULL
);

-- +goose Down
DROP TABLE plx_departments;
