-- +goose Up
-- Link uniquely matching staffing users to existing student accounts so one person
-- has one MDM identity with both student and employee profiles.
CREATE TABLE IF NOT EXISTS employee_seed_users (
    source_key VARCHAR(120) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employee_id BIGINT UNIQUE REFERENCES employees(id) ON DELETE CASCADE
);

WITH candidates AS (
    SELECT e.id AS employee_id, source.id AS source_user_id, source.import_source_key AS source_key,
           COUNT(DISTINCT student.id) AS student_match_count, MIN(student.id) AS student_user_id,
           COUNT(DISTINCT student.id) FILTER (WHERE student.id NOT BETWEEN 1000008 AND 1008426) AS external_match_count,
           MIN(student.id) FILTER (WHERE student.id NOT BETWEEN 1000008 AND 1008426) AS external_user_id
    FROM employees e
    JOIN users source ON source.id = e.user_id
    LEFT JOIN users student
      ON replace(lower(btrim(student.last_name)), 'ё', 'е') = replace(lower(btrim(source.last_name)), 'ё', 'е')
     AND replace(lower(btrim(student.first_name)), 'ё', 'е') = replace(lower(btrim(source.first_name)), 'ё', 'е')
     AND replace(lower(btrim(student.patronymic)), 'ё', 'е') = replace(lower(btrim(source.patronymic)), 'ё', 'е')
    LEFT JOIN user_roles student_role ON student_role.user_id = student.id AND student_role.role = 1
    WHERE source.import_source_key LIKE 'staffing:20261119:%'
      AND student_role.user_id IS NOT NULL
    GROUP BY e.id, source.id, source.import_source_key
), all_seed_employees AS (
    SELECT e.id AS employee_id, source.id AS source_user_id, source.import_source_key AS source_key
    FROM employees e JOIN users source ON source.id=e.user_id
    WHERE source.import_source_key LIKE 'staffing:20261119:%'
), resolved AS (
    SELECT a.employee_id, a.source_user_id, a.source_key,
           CASE WHEN c.external_match_count = 1 THEN c.external_user_id
                WHEN c.student_match_count = 1 THEN c.student_user_id
                ELSE a.source_user_id END AS target_user_id
    FROM all_seed_employees a
    LEFT JOIN candidates c ON c.employee_id=a.employee_id
)
INSERT INTO employee_seed_users(source_key,user_id,employee_id)
SELECT source_key,target_user_id,employee_id FROM resolved
ON CONFLICT(source_key) DO UPDATE SET user_id=EXCLUDED.user_id, employee_id=EXCLUDED.employee_id;

CREATE TEMPORARY TABLE employee_user_merge ON COMMIT DROP AS
SELECT source.id AS old_user_id, link.user_id AS new_user_id
FROM employee_seed_users link
JOIN employees e ON e.id=link.employee_id
JOIN users source ON source.id=e.user_id
WHERE source.id <> link.user_id;

INSERT INTO user_permissions(user_id,permission)
SELECT pairs.new_user_id, existing_permission.permission
FROM user_permissions existing_permission JOIN employee_user_merge pairs ON pairs.old_user_id=existing_permission.user_id
ON CONFLICT(user_id,permission) DO NOTHING;
INSERT INTO user_permission_groups(user_id,permission_group_id)
SELECT pairs.new_user_id, membership.permission_group_id
FROM user_permission_groups membership JOIN employee_user_merge pairs ON pairs.old_user_id=membership.user_id
ON CONFLICT(user_id,permission_group_id) DO NOTHING;
UPDATE dormitory_profiles profile SET user_id=pairs.new_user_id
FROM employee_user_merge pairs
WHERE profile.user_id=pairs.old_user_id
  AND NOT EXISTS (SELECT 1 FROM dormitory_profiles target WHERE target.user_id=pairs.new_user_id);
DELETE FROM dormitory_profiles profile USING employee_user_merge pairs WHERE profile.user_id=pairs.old_user_id;

UPDATE employees e SET user_id=link.user_id
FROM employee_seed_users link
WHERE link.employee_id=e.id AND e.user_id IS DISTINCT FROM link.user_id;
INSERT INTO user_roles(user_id,role)
SELECT DISTINCT user_id,2 FROM employee_seed_users
ON CONFLICT(user_id,role) DO NOTHING;
DELETE FROM users source USING employee_user_merge pairs WHERE source.id=pairs.old_user_id;
DELETE FROM user_permissions existing_permission USING employee_user_merge pairs WHERE existing_permission.user_id=pairs.old_user_id;
DELETE FROM user_permission_groups membership USING employee_user_merge pairs WHERE membership.user_id=pairs.old_user_id;

-- +goose Down
-- No-op: employee and student activity may now share the merged MDM identity.
