-- +goose Up
-- Current-control tests can have multiple correct options per question.
DROP INDEX IF EXISTS one_correct_option_per_question;

-- +goose Down
-- Intentionally do not restore the uniqueness rule: saved tests may now have
-- multiple correct options, so recreating the index could fail or lose data.
