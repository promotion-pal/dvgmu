-- +goose Up
CREATE TABLE faculties (
    id text PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    name text NOT NULL CHECK (btrim(name) <> ''),
    senior_from integer NOT NULL DEFAULT 4 CHECK (senior_from BETWEEN 1 AND 6)
);
CREATE UNIQUE INDEX faculties_name_idx ON faculties (lower(name));

CREATE TABLE course_plans (
    id text PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    term_id text NOT NULL REFERENCES terms,
    faculty_id text NOT NULL REFERENCES faculties,
    course integer NOT NULL CHECK (course BETWEEN 1 AND 6),
    date_from date NOT NULL,
    date_to date NOT NULL CHECK (date_to >= date_from),
    groups jsonb NOT NULL,
    disciplines jsonb NOT NULL CHECK (jsonb_array_length(disciplines) > 0),
    calendar jsonb NOT NULL CHECK (jsonb_array_length(calendar) > 0),
    UNIQUE (term_id, faculty_id, course)
);

ALTER TABLE workload_items ADD COLUMN course_plan_id text REFERENCES course_plans,
    ADD COLUMN discipline_id text,
    ADD CONSTRAINT workload_course_source CHECK (
        (course_plan_id IS NULL AND discipline_id IS NULL) OR
        (course_plan_id IS NOT NULL AND discipline_id IS NOT NULL AND jsonb_array_length(audiences) = 1)
    );
CREATE UNIQUE INDEX workload_course_group_idx ON workload_items
    (course_plan_id, discipline_id, (audiences->0->>'Group')) WHERE course_plan_id IS NOT NULL;
ALTER TABLE academic_periods ADD COLUMN course_plan_id text REFERENCES course_plans;
CREATE INDEX academic_periods_course_plan_idx ON academic_periods (course_plan_id) WHERE course_plan_id IS NOT NULL;

-- +goose Down
ALTER TABLE academic_periods DROP COLUMN course_plan_id;
ALTER TABLE workload_items DROP COLUMN course_plan_id, DROP COLUMN discipline_id;
DROP TABLE course_plans;
DROP TABLE faculties;
