-- +goose Up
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

-- +goose Down
DROP TABLE test_bank_variants;
DROP TABLE test_banks;
