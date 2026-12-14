-- +goose Up
-- Merge seeded student rows into the existing person account when the full
-- name and record book identify the same person. Keep distinct group records.
CREATE TEMPORARY TABLE duplicate_student_identity ON COMMIT DROP AS
SELECT DISTINCT employee_user.id AS target_user_id, seeded_user.id AS duplicate_user_id
FROM employees employee
JOIN employee_seed_users seeded_employee ON seeded_employee.employee_id = employee.id
JOIN users employee_user ON employee_user.id = employee.user_id
JOIN students target_student ON target_student.user_id = employee_user.id
JOIN users seeded_user
  ON seeded_user.id BETWEEN 1000008 AND 1008426
 AND seeded_user.id <> employee_user.id
 AND replace(lower(btrim(seeded_user.last_name)), 'ё', 'е') = replace(lower(btrim(employee_user.last_name)), 'ё', 'е')
 AND replace(lower(btrim(seeded_user.first_name)), 'ё', 'е') = replace(lower(btrim(employee_user.first_name)), 'ё', 'е')
 AND replace(lower(btrim(seeded_user.patronymic)), 'ё', 'е') = replace(lower(btrim(employee_user.patronymic)), 'ё', 'е')
JOIN user_roles student_role ON student_role.user_id = seeded_user.id AND student_role.role = 1
JOIN students duplicate_student
  ON duplicate_student.user_id = seeded_user.id
 AND duplicate_student.record_book = target_student.record_book
WHERE seeded_employee.source_key LIKE 'staffing:20261119:%';

INSERT INTO user_permissions(user_id, permission)
SELECT duplicate.target_user_id, source.permission
FROM duplicate_student_identity duplicate
JOIN user_permissions source ON source.user_id = duplicate.duplicate_user_id
ON CONFLICT(user_id, permission) DO NOTHING;

INSERT INTO user_permission_groups(user_id, permission_group_id)
SELECT duplicate.target_user_id, source.permission_group_id
FROM duplicate_student_identity duplicate
JOIN user_permission_groups source ON source.user_id = duplicate.duplicate_user_id
ON CONFLICT(user_id, permission_group_id) DO NOTHING;

UPDATE students duplicate_student
SET user_id = duplicate.target_user_id
FROM duplicate_student_identity duplicate
WHERE duplicate_student.user_id = duplicate.duplicate_user_id
  AND NOT EXISTS (
      SELECT 1 FROM students existing_student
      WHERE existing_student.user_id = duplicate.target_user_id
        AND existing_student."group" = duplicate_student."group"
        AND existing_student.record_book = duplicate_student.record_book
  );

DELETE FROM students duplicate_student
USING duplicate_student_identity duplicate
WHERE duplicate_student.user_id = duplicate.duplicate_user_id;

UPDATE dormitory_profiles source
SET user_id = duplicate.target_user_id
FROM duplicate_student_identity duplicate
WHERE source.user_id = duplicate.duplicate_user_id
  AND NOT EXISTS (SELECT 1 FROM dormitory_profiles target WHERE target.user_id = duplicate.target_user_id);
DELETE FROM dormitory_profiles source
USING duplicate_student_identity duplicate
WHERE source.user_id = duplicate.duplicate_user_id;

DELETE FROM users duplicate_user
USING duplicate_student_identity duplicate
WHERE duplicate_user.id = duplicate.duplicate_user_id;

UPDATE users
SET email = 'konoplev_rr@fesmu.ru', updated_at = now()
WHERE id IN (SELECT DISTINCT target_user_id FROM duplicate_student_identity);

-- +goose Down
-- No-op: merged student profiles and activity now share one identity.
