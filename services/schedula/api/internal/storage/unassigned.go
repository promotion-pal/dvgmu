package storage

import (
	"context"
	"encoding/json"
	"time"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
	"gorm.io/gorm"
)

const unassignedEventSQL = `events.date IS NOT NULL AND events.start_minute IS NOT NULL AND events.duration_minutes > 0
	AND events.subject_id IS NOT NULL AND events.room_id IS NULL AND events.instructor_id = ''
	AND (events.other_instructors IS NULL OR events.other_instructors IN ('null'::jsonb, '[]'::jsonb))
	AND NOT EXISTS (SELECT 1 FROM event_rooms WHERE event_id = events.id)
	AND EXTRACT(ISODOW FROM events.date) <> 7 AND NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)
	AND EXISTS (SELECT 1 FROM terms WHERE id = events.term_id AND NOT separate_archive AND events.date BETWEEN date_from AND date_to)`

type UnassignedLesson struct {
	EventID       string
	Revision      int32
	Date          time.Time
	StartMinute   int32
	Type          scheduleenum.EventType
	SubjectName   string
	GroupName     string
	SubgroupLabel string
	Course        int32
	FacultyName   string
	Visible       bool
}

func (s *Storage) unassignedInSemester(ctx context.Context, term string, semester int32, ids []string) *gorm.DB {
	query := s.db.WithContext(ctx).Model(&models.Event{}).
		Joins("JOIN terms t ON t.id = events.term_id").
		Where("events.term_id = ? AND events.status = ?", term, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Where(unassignedEventSQL)
	if len(ids) > 0 {
		return query.Where("events.id IN ?", ids).Where(eventSemester+" = ?", semester)
	}
	return query.Joins(`LEFT JOIN (
		SELECT ch.event_id, max(cp.semester) AS semester
		FROM course_plans cp JOIN workload_items w ON w.course_plan_id = cp.id
		JOIN workload_charges ch ON ch.workload_id = w.id
		WHERE w.term_id = ? AND w.course_plan_id IS NOT NULL GROUP BY ch.event_id
	) plan_semester ON plan_semester.event_id = events.id`, term).
		Where("COALESCE(plan_semester.semester, "+calendarSemester+") = ?", semester)
}

func (s *Storage) UnassignedInSemester(ctx context.Context, term string, semester int32) ([]UnassignedLesson, error) {
	var rows []UnassignedLesson
	err := s.unassignedInSemester(ctx, term, semester, nil).
		Joins("JOIN subjects ON subjects.id = events.subject_id").
		Joins(`CROSS JOIN LATERAL (SELECT a->>'Group' AS group_name, max((a->>'Course')::integer) AS course,
			string_agg(DISTINCT NULLIF(a->>'Subgroup',''), ', ' ORDER BY NULLIF(a->>'Subgroup','')) AS subgroup_label
			FROM jsonb_array_elements(events.audiences) a WHERE a->>'Group' <> '' GROUP BY a->>'Group') audience`).
		Joins(`LEFT JOIN course_plans p ON p.term_id = events.term_id AND p.deleted_at IS NULL AND p.semester = ?
			AND p.course = audience.course AND jsonb_exists(p.groups, audience.group_name)`, semester).
		Joins("LEFT JOIN faculties f ON f.id = p.faculty_id").
		Joins("LEFT JOIN unassigned_visibility v ON v.event_id = events.id AND v.group_name = audience.group_name AND v.revision = events.revision").
		Select(`events.id AS event_id, events.revision, events.date, events.start_minute, events.type, subjects.name AS subject_name,
			audience.group_name, audience.subgroup_label, audience.course, f.name AS faculty_name, v.event_id IS NOT NULL AS visible`).
		Order("events.date, events.start_minute, events.id, audience.group_name").Find(&rows).Error
	return rows, err
}

type VisibilityChange struct {
	EventID   string `json:"event_id"`
	GroupName string `json:"group_name"`
	Revision  int32  `json:"revision"`
	Visible   bool   `json:"visible"`
}

func (s *Storage) SetUnassignedVisibility(ctx context.Context, term string, semester int32, changes []VisibilityChange) (bool, error) {
	var ids []string
	if len(changes) < 1000 {
		ids = make([]string, len(changes))
		for i, change := range changes {
			ids[i] = change.EventID
		}
	}
	var events []models.Event
	if err := s.unassignedInSemester(ctx, term, semester, ids).
		Select("events.id", "events.revision", "events.audiences").Find(&events).Error; err != nil {
		return false, err
	}
	revisions := make(map[[2]string]int32, len(events))
	for _, event := range events {
		for _, a := range event.Audiences {
			revisions[[2]string{event.ID, a.Group}] = event.Revision
		}
	}
	for _, c := range changes {
		if revisions[[2]string{c.EventID, c.GroupName}] != c.Revision {
			return false, nil
		}
	}
	data, err := json.Marshal(changes)
	if err != nil {
		return false, err
	}
	err = s.db.WithContext(ctx).Exec(`WITH changes AS (
			SELECT * FROM jsonb_to_recordset(?::jsonb) AS c(event_id text, group_name text, revision integer, visible boolean)
		),
		hidden AS (DELETE FROM unassigned_visibility v USING changes c
			WHERE NOT c.visible AND v.event_id = c.event_id AND v.group_name = c.group_name)
		INSERT INTO unassigned_visibility(event_id, group_name, revision)
		SELECT event_id, group_name, revision FROM changes WHERE visible
		ON CONFLICT (event_id, group_name) DO UPDATE SET revision = EXCLUDED.revision`, string(data)).Error
	return err == nil, err
}
