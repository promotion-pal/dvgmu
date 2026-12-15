-- +goose Up
CREATE TABLE clinic_content (
    id BIGSERIAL PRIMARY KEY,
    collection VARCHAR(80) NOT NULL,
    slug VARCHAR(180) NOT NULL,
    title VARCHAR(300) NOT NULL,
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_clinic_content_collection_slug UNIQUE (collection, slug)
);

CREATE INDEX idx_clinic_content_collection_status_order
    ON clinic_content (collection, status, sort_order, id);


CREATE TABLE campus_lessons (
 id bigserial PRIMARY KEY, student_id bigint NOT NULL, subject text NOT NULL,
 teacher text NOT NULL, semester text NOT NULL, lesson_date date NOT NULL,
 grade smallint NOT NULL CHECK(grade BETWEEN 0 AND 5),
 attendance smallint NOT NULL CHECK(attendance BETWEEN 1 AND 4),
 absence_reason smallint NOT NULL CHECK(absence_reason BETWEEN 0 AND 6),
 note text NOT NULL, author_id bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campus_lessons_student_date ON campus_lessons(student_id,lesson_date);

CREATE TABLE campus_residences (user_id bigint PRIMARY KEY, building integer NOT NULL CHECK(building IN (2,3,4)), room text NOT NULL);
CREATE TABLE dormitory_registrations (id bigserial PRIMARY KEY,user_id bigint NOT NULL,duty_date date NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(), building integer NOT NULL, floor integer NOT NULL,
    CONSTRAINT uq_dorm_reg_floor_date UNIQUE(building, floor, duty_date), UNIQUE(user_id,duty_date));
-- +goose StatementBegin
CREATE FUNCTION campus_duty_floor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT building, room::integer / 100 INTO STRICT NEW.building, NEW.floor
        FROM campus_residences WHERE user_id = NEW.user_id FOR SHARE;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER campus_duty_slot BEFORE INSERT OR UPDATE OF duty_date ON dormitory_registrations
    FOR EACH ROW EXECUTE FUNCTION campus_duty_floor();
CREATE TABLE campus_files (id bigserial PRIMARY KEY,owner_id bigint NOT NULL, mime text NOT NULL, content bytea NOT NULL);
CREATE TABLE tests (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    test_type VARCHAR(16) NOT NULL CHECK (test_type IN ('current', 'exam')),
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE test_questions (
    id BIGSERIAL PRIMARY KEY,
    test_id BIGINT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    prompt TEXT NOT NULL,
    UNIQUE (test_id, position)
);
CREATE TABLE test_options (
    id BIGSERIAL PRIMARY KEY,
    question_id BIGINT NOT NULL REFERENCES test_questions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    text TEXT NOT NULL,
    is_correct BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (question_id, position)
);
CREATE UNIQUE INDEX one_correct_option_per_question ON test_options(question_id) WHERE is_correct;
CREATE TABLE test_sessions (
    id BIGSERIAL PRIMARY KEY,
    test_id BIGINT NOT NULL REFERENCES tests(id) ON DELETE RESTRICT,
    created_by_user_id BIGINT NOT NULL,
    mode VARCHAR(16) NOT NULL CHECK (mode IN ('supervised', 'self')),
    status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE test_session_groups (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    group_code TEXT NOT NULL,
    faculty TEXT NOT NULL DEFAULT '',
    specialty TEXT NOT NULL DEFAULT '',
    discipline TEXT NOT NULL DEFAULT '',
    semester TEXT NOT NULL DEFAULT '',
    UNIQUE (session_id, group_code)
);
CREATE INDEX test_session_groups_group_code_idx ON test_session_groups(group_code);
CREATE TABLE test_attempts (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL,
    group_code TEXT NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('in_progress', 'completed', 'expired')),
    started_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    correct_count INTEGER NOT NULL DEFAULT 0,
    total_count INTEGER NOT NULL DEFAULT 0,
    score_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
    UNIQUE (session_id, user_id)
);
CREATE INDEX test_attempts_session_idx ON test_attempts(session_id, started_at);
CREATE TABLE test_answers (
    id BIGSERIAL PRIMARY KEY,
    attempt_id BIGINT NOT NULL REFERENCES test_attempts(id) ON DELETE CASCADE,
    question_id BIGINT NOT NULL REFERENCES test_questions(id) ON DELETE RESTRICT,
    option_id BIGINT NOT NULL REFERENCES test_options(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (attempt_id, question_id)
);
ALTER TABLE tests
    ADD COLUMN exam_kind VARCHAR(20) NOT NULL DEFAULT '';

ALTER TABLE tests
    ADD CONSTRAINT tests_exam_kind_check CHECK (
        (test_type = 'current' AND exam_kind = '') OR
        (test_type = 'exam' AND exam_kind IN ('', 'gia', 'pre_exam'))
    );
ALTER TABLE tests
    ADD COLUMN discipline VARCHAR(32) NOT NULL DEFAULT 'unspecified'
        CHECK (discipline IN ('unspecified', 'anatomy', 'pathophysiology', 'physiology')),
    ADD COLUMN faculty_code INTEGER NOT NULL DEFAULT 0
        CHECK (faculty_code IN (0, 10, 20, 30, 40, 71)),
    ADD COLUMN course INTEGER NOT NULL DEFAULT 0 CHECK (course BETWEEN 0 AND 6),
    ADD COLUMN group_codes JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(group_codes) = 'array');

UPDATE tests SET discipline = CASE lower(btrim(subject))
    WHEN 'анатомия' THEN 'anatomy'
    WHEN 'патофизиология' THEN 'pathophysiology'
    WHEN 'физиология' THEN 'physiology'
    ELSE 'unspecified'
END;

ALTER TABLE test_sessions
    ADD COLUMN target_scope VARCHAR(16) NOT NULL DEFAULT 'groups'
        CHECK (target_scope IN ('course', 'groups'));
ALTER TABLE tests
    ADD COLUMN excellent_from_percent SMALLINT NOT NULL DEFAULT 90,
    ADD COLUMN good_from_percent SMALLINT NOT NULL DEFAULT 80,
    ADD COLUMN satisfactory_from_percent SMALLINT NOT NULL DEFAULT 70,
    ADD CONSTRAINT tests_grade_thresholds_valid CHECK (
        excellent_from_percent BETWEEN 1 AND 100
        AND good_from_percent BETWEEN 1 AND 100
        AND satisfactory_from_percent BETWEEN 1 AND 100
        AND excellent_from_percent > good_from_percent
        AND good_from_percent > satisfactory_from_percent
    );

ALTER TABLE test_sessions
    ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 30;

UPDATE test_sessions AS sessions
SET duration_minutes = tests.duration_minutes
FROM tests
WHERE tests.id = sessions.test_id;

ALTER TABLE test_sessions
    ADD CONSTRAINT test_sessions_duration_minutes_positive CHECK (duration_minutes > 0);

ALTER TABLE tests DROP COLUMN duration_minutes;
ALTER TABLE test_sessions
    ADD COLUMN opens_at TIMESTAMPTZ,
    ADD COLUMN closes_at TIMESTAMPTZ,
    ADD CONSTRAINT test_sessions_availability_window_valid CHECK (
        (opens_at IS NULL AND closes_at IS NULL)
        OR (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at < closes_at)
    );
ALTER TABLE test_sessions
    ADD COLUMN question_count INTEGER NOT NULL DEFAULT 0;

UPDATE test_sessions AS sessions
SET question_count = (
    SELECT COUNT(*)
    FROM test_questions AS questions
    WHERE questions.test_id = sessions.test_id
);

ALTER TABLE test_sessions
    ADD CONSTRAINT test_sessions_question_count_positive CHECK (question_count > 0);

ALTER TABLE test_attempts
    ADD COLUMN question_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE test_attempts
    ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 30;

UPDATE test_attempts AS attempts
SET duration_minutes = sessions.duration_minutes
FROM test_sessions AS sessions
WHERE sessions.id = attempts.session_id;
ALTER TABLE test_answers
    DROP CONSTRAINT IF EXISTS test_answers_attempt_id_question_id_key;
DROP INDEX IF EXISTS idx_test_answer_attempt_question;
CREATE UNIQUE INDEX idx_test_answer_attempt_question_option
    ON test_answers(attempt_id, question_id, option_id);
CREATE TABLE test_banks (
    id BIGSERIAL PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    title TEXT NOT NULL,
    test_type VARCHAR(16) NOT NULL CHECK (test_type IN ('current', 'exam')),
    exam_kind VARCHAR(20) NOT NULL DEFAULT '',
    specialty VARCHAR(255) NOT NULL DEFAULT '',
    discipline VARCHAR(32) NOT NULL CHECK (discipline IN ('anatomy', 'pathophysiology', 'physiology', 'pedagogy')),
    faculty_code INTEGER NOT NULL CHECK (faculty_code IN (10, 11, 20, 30, 40, 55, 56, 57, 60, 62, 64, 71)),
    course INTEGER NOT NULL CHECK (course BETWEEN 1 AND 6),
    academic_year VARCHAR(16) NOT NULL DEFAULT '',
    season VARCHAR(16) NOT NULL DEFAULT '',
    variant_count INTEGER NOT NULL DEFAULT 1 CHECK (variant_count BETWEEN 1 AND 100),
    duration_minutes INTEGER NOT NULL DEFAULT 20 CHECK (duration_minutes BETWEEN 1 AND 600),
    excellent_from_percent SMALLINT NOT NULL DEFAULT 90,
    good_from_percent SMALLINT NOT NULL DEFAULT 80,
    satisfactory_from_percent SMALLINT NOT NULL DEFAULT 70,
    sections JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sections) = 'array'),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT test_banks_exam_kind_check CHECK (
        (test_type = 'current' AND exam_kind = '') OR
        (test_type = 'exam' AND exam_kind IN ('gia', 'pre_exam'))
    ),
    CONSTRAINT test_banks_grade_thresholds_valid CHECK (
        excellent_from_percent BETWEEN 1 AND 100 AND good_from_percent BETWEEN 1 AND 100
        AND satisfactory_from_percent BETWEEN 1 AND 100
        AND excellent_from_percent > good_from_percent AND good_from_percent > satisfactory_from_percent
    )
);
CREATE INDEX test_banks_type_updated_idx ON test_banks(test_type, updated_at DESC, id DESC);
CREATE TABLE test_bank_variants (
    id BIGSERIAL PRIMARY KEY,
    bank_id BIGINT NOT NULL REFERENCES test_banks(id) ON DELETE CASCADE,
    bank_revision BIGINT NOT NULL,
    test_id BIGINT NOT NULL UNIQUE REFERENCES tests(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX test_bank_variants_bank_idx ON test_bank_variants(bank_id, id DESC);
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_faculty_code_check;
ALTER TABLE tests ADD CONSTRAINT tests_faculty_code_check
    CHECK (faculty_code IN (0, 10, 11, 20, 30, 40, 55, 56, 57, 60, 62, 64, 71));
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_discipline_check;
ALTER TABLE tests ADD CONSTRAINT tests_discipline_check
    CHECK (discipline IN ('unspecified', 'anatomy', 'pathophysiology', 'physiology', 'pedagogy'));

ALTER TABLE test_banks DROP CONSTRAINT IF EXISTS test_banks_discipline_check;
ALTER TABLE test_banks ADD CONSTRAINT test_banks_discipline_check
    CHECK (discipline IN ('anatomy', 'pathophysiology', 'physiology', 'pedagogy'));
ALTER TABLE test_sessions
    ADD COLUMN show_result BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE test_sessions
    DROP CONSTRAINT IF EXISTS test_sessions_target_scope_check;

ALTER TABLE test_sessions
    ADD CONSTRAINT test_sessions_target_scope_check
        CHECK (target_scope IN ('course', 'groups', 'student')),
    ADD COLUMN student_user_id BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN student_full_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_record_book VARCHAR(7) NOT NULL DEFAULT '',
    ADD COLUMN student_group_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_faculty TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_faculty_code INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN student_course INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN student_education_form TEXT NOT NULL DEFAULT '',
    ADD COLUMN student_admission_year INTEGER NOT NULL DEFAULT 0;
CREATE TABLE test_session_students (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL,
    full_name TEXT NOT NULL,
    record_book VARCHAR(7) NOT NULL,
    group_code TEXT NOT NULL DEFAULT '',
    faculty TEXT NOT NULL DEFAULT '',
    faculty_code INTEGER NOT NULL DEFAULT 0,
    course INTEGER NOT NULL DEFAULT 0,
    education_form TEXT NOT NULL DEFAULT '',
    admission_year INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT test_session_students_session_user_unique UNIQUE (session_id, user_id)
);

CREATE INDEX idx_test_session_students_session_id ON test_session_students(session_id);
CREATE INDEX idx_test_session_students_user_id ON test_session_students(user_id);
ALTER TABLE test_questions
    ADD COLUMN section TEXT NOT NULL DEFAULT '';

CREATE TABLE test_session_section_quotas (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
    section TEXT NOT NULL,
    question_count INTEGER NOT NULL CHECK (question_count >= 0),
    CONSTRAINT test_session_section_quotas_session_section_unique UNIQUE (session_id, section)
);

CREATE INDEX idx_test_session_section_quotas_session_id ON test_session_section_quotas(session_id);
-- Disciplines are supplied by the curriculum catalog and may be arbitrary names.
ALTER TABLE tests ALTER COLUMN discipline TYPE TEXT;
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_discipline_check;
ALTER TABLE tests ADD CONSTRAINT tests_discipline_check
    CHECK (char_length(btrim(discipline)) > 0);
ALTER TABLE tests ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE test_sessions ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX idx_tests_archived ON tests (archived);
CREATE INDEX idx_test_sessions_archived ON test_sessions (archived);
ALTER TABLE test_sessions
    ADD COLUMN results_approved BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE test_sessions
    ALTER COLUMN results_approved SET DEFAULT FALSE;

ALTER TABLE test_attempts
    ADD COLUMN rules_accepted_at TIMESTAMPTZ;

UPDATE test_attempts
SET rules_accepted_at = started_at
WHERE rules_accepted_at IS NULL;

ALTER TABLE test_attempts
    ALTER COLUMN rules_accepted_at SET NOT NULL;
-- Current-control tests can have multiple correct options per question.
DROP INDEX IF EXISTS one_correct_option_per_question;
ALTER TABLE test_questions
    ADD COLUMN image_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tests ADD COLUMN variant_source_test_id BIGINT NOT NULL DEFAULT 0;
CREATE INDEX idx_tests_variant_source_test_id ON tests (variant_source_test_id) WHERE variant_source_test_id <> 0;
ALTER TABLE tests
    ADD COLUMN teaching_sector_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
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
DROP TABLE test_session_section_quotas, test_session_students, test_bank_variants, test_banks,
    test_answers, test_attempts, test_session_groups, test_sessions, test_options, test_questions, tests,
    campus_files, dormitory_registrations, campus_residences, campus_lessons, clinic_content;
DROP FUNCTION campus_duty_floor();
