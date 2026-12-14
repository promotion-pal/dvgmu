-- +goose Up
CREATE TABLE subgroup_memberships (
    student_id text NOT NULL CHECK (btrim(student_id) <> ''),
    "group" text NOT NULL CHECK (btrim("group") <> ''),
    subgroup text NOT NULL CHECK (btrim(subgroup) <> ''),
    date_from date NOT NULL,
    date_to date NOT NULL CHECK (date_to >= date_from),
    PRIMARY KEY (student_id, "group", date_from)
);

-- +goose Down
DROP TABLE subgroup_memberships;
