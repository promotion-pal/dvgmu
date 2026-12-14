-- +goose Up
ALTER TABLE test_sessions
    ADD COLUMN test_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE test_questions
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE test_questions
    DROP CONSTRAINT IF EXISTS test_questions_test_id_position_key;

CREATE UNIQUE INDEX idx_test_questions_active_position
    ON test_questions (test_id, position)
    WHERE is_active = TRUE;

ALTER TABLE test_answers
    DROP CONSTRAINT IF EXISTS test_answers_attempt_id_question_id_key;

ALTER TABLE test_answers
    ADD CONSTRAINT test_answers_attempt_question_option_key
        UNIQUE (attempt_id, question_id, option_id);

UPDATE test_sessions AS session
SET test_snapshot_json = jsonb_build_object(
    'ID', test.id,
    'OwnerUserID', test.owner_user_id,
    'Title', test.title,
    'Subject', test.subject,
    'Discipline', test.discipline,
    'FacultyCode', test.faculty_code,
    'Course', test.course,
    'LegacyGroupCodes', COALESCE(test.group_codes, '[]'::jsonb),
    'TeachingSectorIDs', COALESCE(test.teaching_sector_ids, '[]'::jsonb),
    'ExcellentFromPercent', test.excellent_from_percent,
    'GoodFromPercent', test.good_from_percent,
    'SatisfactoryFromPercent', test.satisfactory_from_percent,
    'Type', test.test_type,
    'ExamKind', test.exam_kind,
    'Archived', test.archived,
    'VariantSourceTestID', test.variant_source_test_id,
    'QuestionCount', questions.question_count,
    'CreatedAt', test.created_at,
    'UpdatedAt', test.updated_at,
    'Questions', questions.items
)
FROM tests AS test
CROSS JOIN LATERAL (
    SELECT
        COUNT(question.id)::INTEGER AS question_count,
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'ID', question.id,
                    'TestID', question.test_id,
                    'Position', question.position,
                    'Prompt', question.prompt,
                    'Section', question.section,
                    'ImageFileIDs', COALESCE(question.image_file_ids, '[]'::jsonb),
                    'Active', TRUE,
                    'Options', COALESCE(options.items, '[]'::jsonb)
                ) ORDER BY question.position
            ) FILTER (WHERE question.id IS NOT NULL),
            '[]'::jsonb
        ) AS items
    FROM test_questions AS question
    LEFT JOIN LATERAL (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'ID', option.id,
                    'QuestionID', option.question_id,
                    'Position', option.position,
                    'Text', option.text,
                    'IsCorrect', option.is_correct
                ) ORDER BY option.position
            ),
            '[]'::jsonb
        ) AS items
        FROM test_options AS option
        WHERE option.question_id = question.id
    ) AS options ON TRUE
    WHERE question.test_id = test.id
) AS questions
WHERE session.test_id = test.id;

-- +goose Down
-- Intentionally irreversible: issued snapshots, saved multi-option answers,
-- and archived question versions must remain available after the migration.
