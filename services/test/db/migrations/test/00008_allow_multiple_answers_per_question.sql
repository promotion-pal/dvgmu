-- +goose Up
ALTER TABLE test_answers
    DROP CONSTRAINT IF EXISTS test_answers_attempt_id_question_id_key;
DROP INDEX IF EXISTS idx_test_answer_attempt_question;
CREATE UNIQUE INDEX idx_test_answer_attempt_question_option
    ON test_answers(attempt_id, question_id, option_id);

-- +goose Down
DROP INDEX IF EXISTS idx_test_answer_attempt_question_option;
ALTER TABLE test_answers
    ADD CONSTRAINT test_answers_attempt_id_question_id_key UNIQUE (attempt_id, question_id);
