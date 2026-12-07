-- +goose Up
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

-- +goose Down
ALTER TABLE tests
    ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes > 0);
ALTER TABLE test_sessions DROP CONSTRAINT test_sessions_duration_minutes_positive;
ALTER TABLE test_sessions DROP COLUMN duration_minutes;
ALTER TABLE tests DROP CONSTRAINT tests_grade_thresholds_valid;
ALTER TABLE tests DROP COLUMN satisfactory_from_percent, DROP COLUMN good_from_percent, DROP COLUMN excellent_from_percent;
