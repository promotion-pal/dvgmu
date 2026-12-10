-- +goose Up
-- Normalize names imported from the roster (source workbook stores them in uppercase).
UPDATE users
SET first_name = initcap(first_name),
    last_name = initcap(last_name),
    patronymic = initcap(patronymic)
FROM students
WHERE students.user_id = users.id
  AND users.id BETWEEN 1000008 AND 1008426;

-- +goose Down
-- Restore the uppercase representation used by the source roster.
UPDATE users
SET first_name = upper(first_name),
    last_name = upper(last_name),
    patronymic = upper(patronymic)
FROM students
WHERE students.user_id = users.id
  AND users.id BETWEEN 1000008 AND 1008426;
