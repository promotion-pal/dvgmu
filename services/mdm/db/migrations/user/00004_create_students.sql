-- +goose Up
CREATE TABLE students (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
    "group" VARCHAR(255) NOT NULL,
    record_book VARCHAR(255) NOT NULL,
    status SMALLINT NOT NULL,
    education_form SMALLINT NOT NULL,
    needs_dormitory BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_students_user_id ON students (user_id);
CREATE UNIQUE INDEX idx_students_user_group_record_book ON students (user_id, "group", record_book);

-- +goose Down
DROP TABLE students;
