-- +goose Up
CREATE TABLE faculty_cycle_courses (
    term_id text NOT NULL REFERENCES terms,
    faculty_id text NOT NULL REFERENCES faculties,
    cycle_from_course integer NOT NULL CHECK (cycle_from_course BETWEEN 1 AND 6),
    PRIMARY KEY (term_id, faculty_id)
);

-- +goose Down
DROP TABLE faculty_cycle_courses;
