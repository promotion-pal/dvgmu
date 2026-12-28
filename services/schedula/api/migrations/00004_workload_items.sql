-- +goose Up
CREATE TABLE workload_items (
    id text PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    term_id text NOT NULL REFERENCES terms(id),
    subject_id text NOT NULL REFERENCES subjects(id),
    type integer NOT NULL,
    audiences jsonb NOT NULL CHECK (jsonb_array_length(audiences) > 0),
    instructor_id text NOT NULL CHECK (btrim(instructor_id) <> ''),
    date_from date NOT NULL,
    date_to date NOT NULL CHECK (date_to >= date_from),
    planned_hours integer NOT NULL CHECK (planned_hours > 0),
    hours_per_class integer NOT NULL CHECK (hours_per_class > 0),
    duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
    equipment jsonb
);
CREATE INDEX workload_items_term_idx ON workload_items (term_id);

-- +goose Down
DROP TABLE workload_items;
