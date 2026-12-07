-- +goose Up
ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_discipline_check;
ALTER TABLE tests ADD CONSTRAINT tests_discipline_check
    CHECK (discipline IN ('unspecified', 'anatomy', 'pathophysiology', 'physiology', 'pedagogy'));

ALTER TABLE test_banks DROP CONSTRAINT IF EXISTS test_banks_discipline_check;
ALTER TABLE test_banks ADD CONSTRAINT test_banks_discipline_check
    CHECK (discipline IN ('anatomy', 'pathophysiology', 'physiology', 'pedagogy'));

-- +goose Down
ALTER TABLE test_banks DROP CONSTRAINT IF EXISTS test_banks_discipline_check;
ALTER TABLE test_banks ADD CONSTRAINT test_banks_discipline_check
    CHECK (discipline IN ('anatomy', 'pathophysiology', 'physiology'));

ALTER TABLE tests DROP CONSTRAINT IF EXISTS tests_discipline_check;
ALTER TABLE tests ADD CONSTRAINT tests_discipline_check
    CHECK (discipline IN ('unspecified', 'anatomy', 'pathophysiology', 'physiology'));
