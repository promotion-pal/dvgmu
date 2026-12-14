-- +goose Up
ALTER TABLE subjects ADD COLUMN department_id integer NOT NULL DEFAULT 0;
WITH assignments AS (
    SELECT subject_id, department_id FROM workload_items
    UNION ALL
    SELECT subject_id, department_id FROM events WHERE deleted_at IS NULL
    UNION ALL
    SELECT d->>'SubjectID', (d->>'DepartmentID')::integer
    FROM course_plans CROSS JOIN LATERAL jsonb_array_elements(disciplines) d
), owners AS (
    SELECT subject_id, min(department_id) AS department_id
    FROM assignments WHERE department_id > 0
    GROUP BY subject_id HAVING min(department_id) = max(department_id)
)
UPDATE subjects SET department_id = owners.department_id FROM owners WHERE subjects.id = owners.subject_id;
CREATE INDEX department_rooms_room_idx ON department_rooms(room_id);

-- +goose Down
DROP INDEX department_rooms_room_idx;
ALTER TABLE subjects DROP COLUMN department_id;
