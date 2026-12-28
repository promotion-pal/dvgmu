-- +goose Up
UPDATE workload_items AS w
SET duration_minutes = norm.minutes, revision = w.revision + 1
FROM (VALUES (1, 45), (2, 100), (3, 145), (4, 185), (5, 255)) AS norm(hours, minutes)
WHERE w.hours_per_class = norm.hours AND w.duration_minutes <> norm.minutes;

-- +goose Down
SELECT 1;
