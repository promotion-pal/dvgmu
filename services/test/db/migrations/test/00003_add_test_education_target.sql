-- +goose Up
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

-- +goose Down
ALTER TABLE test_sessions DROP COLUMN target_scope;
ALTER TABLE tests DROP COLUMN group_codes, DROP COLUMN course, DROP COLUMN faculty_code, DROP COLUMN discipline;
