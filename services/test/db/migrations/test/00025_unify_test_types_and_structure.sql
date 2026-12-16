-- +goose Up
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_exam_kind_check;
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_test_type_check;

UPDATE tests SET test_type = CASE
    WHEN test_type = 'current' THEN 'current'
    WHEN exam_kind = 'gia' THEN 'gia'
    WHEN exam_kind = 'pre_exam' THEN 'pre_exam'
    ELSE 'exam'
END;

ALTER TABLE tests ADD CONSTRAINT tests_test_type_check
    CHECK (test_type IN ('current', 'exam', 'pre_exam', 'gia'));
ALTER TABLE tests DROP COLUMN exam_kind;
ALTER TABLE tests RENAME COLUMN gia_section_quotas TO section_quotas;
ALTER TABLE test_sessions RENAME COLUMN gia_random_per_student TO random_per_student;

UPDATE test_sessions
SET test_snapshot_json = (test_snapshot_json - 'ExamKind' - 'GiaSectionQuotas')
    || jsonb_build_object(
        'Type', CASE WHEN test_snapshot_json->>'Type' = 'current' THEN 'current'
                     WHEN test_snapshot_json->>'ExamKind' = 'gia' THEN 'gia'
                     WHEN test_snapshot_json->>'ExamKind' = 'pre_exam' THEN 'pre_exam'
                     ELSE 'exam' END,
        'SectionQuotas', COALESCE(test_snapshot_json->'GiaSectionQuotas', '[]'::jsonb)
    )
WHERE test_snapshot_json ? 'Type';

-- +goose Down
-- +goose StatementBegin
DO $$ BEGIN
    RAISE EXCEPTION 'Test type consolidation cannot be rolled back automatically';
END $$;
-- +goose StatementEnd
