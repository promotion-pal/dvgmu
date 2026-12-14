-- +goose Up
ALTER TABLE tasks ADD COLUMN result_rating INTEGER
    CONSTRAINT tasks_result_rating_check CHECK (result_rating BETWEEN 1 AND 5);

-- +goose Down
ALTER TABLE tasks DROP COLUMN result_rating;
