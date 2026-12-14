-- +goose Up
-- Prefer a single existing, non-seed student identity when an employee name
-- collides with multiple imported student rows. Keep all student rows intact.
CREATE TEMPORARY TABLE employee_user_merge ON COMMIT DROP AS
WITH candidate_students AS (
    SELECT employee.id AS employee_id,
           employee_user.id AS old_user_id,
           MIN(student_user.id) AS new_user_id,
           COUNT(DISTINCT student_user.id) AS student_match_count
    FROM employees employee
    JOIN users employee_user ON employee_user.id = employee.user_id
    JOIN employee_seed_users seeded ON seeded.employee_id = employee.id
    JOIN user_roles employee_role ON employee_role.user_id = employee_user.id AND employee_role.role = 2
    LEFT JOIN user_roles employee_student_role ON employee_student_role.user_id = employee_user.id AND employee_student_role.role = 1
    LEFT JOIN users student_user
      ON replace(lower(btrim(student_user.last_name)), 'ё', 'е') = replace(lower(btrim(employee_user.last_name)), 'ё', 'е')
     AND replace(lower(btrim(student_user.first_name)), 'ё', 'е') = replace(lower(btrim(employee_user.first_name)), 'ё', 'е')
     AND replace(lower(btrim(student_user.patronymic)), 'ё', 'е') = replace(lower(btrim(employee_user.patronymic)), 'ё', 'е')
     AND student_user.id NOT BETWEEN 1000008 AND 1008426
    LEFT JOIN user_roles student_role ON student_role.user_id = student_user.id AND student_role.role = 1
    WHERE seeded.source_key LIKE 'staffing:20261119:%'
      AND employee_student_role.user_id IS NULL
      AND student_role.user_id IS NOT NULL
    GROUP BY employee.id, employee_user.id
), unique_matches AS (
    SELECT employee_id, old_user_id, new_user_id
    FROM candidate_students
    WHERE student_match_count = 1
)
SELECT * FROM unique_matches;

INSERT INTO user_permissions(user_id, permission)
SELECT pairs.new_user_id, source.permission
FROM employee_user_merge pairs
JOIN user_permissions source ON source.user_id = pairs.old_user_id
ON CONFLICT(user_id, permission) DO NOTHING;

INSERT INTO user_permission_groups(user_id, permission_group_id)
SELECT pairs.new_user_id, source.permission_group_id
FROM employee_user_merge pairs
JOIN user_permission_groups source ON source.user_id = pairs.old_user_id
ON CONFLICT(user_id, permission_group_id) DO NOTHING;

UPDATE dormitory_profiles source
SET user_id = pairs.new_user_id
FROM employee_user_merge pairs
WHERE source.user_id = pairs.old_user_id
  AND NOT EXISTS (SELECT 1 FROM dormitory_profiles target WHERE target.user_id = pairs.new_user_id);
DELETE FROM dormitory_profiles source
USING employee_user_merge pairs
WHERE source.user_id = pairs.old_user_id;

UPDATE employee_seed_users seeded
SET user_id = pairs.new_user_id
FROM employee_user_merge pairs
WHERE seeded.employee_id = pairs.employee_id;

UPDATE employees employee
SET user_id = pairs.new_user_id
FROM employee_user_merge pairs
WHERE employee.id = pairs.employee_id;

INSERT INTO user_roles(user_id, role)
SELECT DISTINCT new_user_id, 2 FROM employee_user_merge
ON CONFLICT(user_id, role) DO NOTHING;

DELETE FROM users source
USING employee_user_merge pairs
WHERE source.id = pairs.old_user_id;

-- +goose Down
-- No-op: merged employee and student identities share one account and activity.
