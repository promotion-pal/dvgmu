-- +goose Up
ALTER TABLE tests
    ADD COLUMN exam_kind VARCHAR(20) NOT NULL DEFAULT '';

ALTER TABLE tests
    ADD CONSTRAINT tests_exam_kind_check CHECK (
        (test_type = 'current' AND exam_kind = '') OR
        (test_type = 'exam' AND exam_kind IN ('', 'gia', 'pre_exam'))
    );

-- +goose Down
ALTER TABLE tests DROP CONSTRAINT tests_exam_kind_check;
ALTER TABLE tests DROP COLUMN exam_kind;
