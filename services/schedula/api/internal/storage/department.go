package storage

import (
	"context"
	"encoding/json"
	"slices"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	facilities "fesmu/contract/facilities/service"
	scheduleenum "fesmu/contract/schedula/enum"
	"gorm.io/gorm"
)

type DepartmentRoom struct {
	DepartmentID int32
	RoomID       string
}

func (s *Storage) AssignedRooms(ctx context.Context, department int32) ([]models.Room, error) {
	var rooms []models.Room
	err := s.activeRooms(ctx).Joins("JOIN department_rooms d ON d.room_id = rooms.id").
		Where("d.department_id = ? AND NOT EXISTS (SELECT 1 FROM department_rooms other WHERE other.room_id = d.room_id AND other.department_id <> d.department_id)", department).
		Find(&rooms).Error
	return rooms, err
}

func (s *Storage) DepartmentRooms(ctx context.Context) ([]DepartmentRoom, error) {
	var rows []DepartmentRoom
	err := s.db.WithContext(ctx).Order("department_id, room_id").Find(&rows).Error
	return rows, err
}

func (s *Storage) RoomDepartments(ctx context.Context, roomIDs []string) ([]int32, error) {
	if len(roomIDs) == 0 {
		return nil, nil
	}
	var departments []int32
	err := s.db.WithContext(ctx).Model(&DepartmentRoom{}).Distinct("department_id").
		Where("room_id IN ?", roomIDs).Pluck("department_id", &departments).Error
	return departments, err
}

func (s *Storage) SetDepartmentRoom(ctx context.Context, department int32, room string, assigned bool) (bool, error) {
	db := s.db.WithContext(ctx)
	if assigned {
		var taken bool
		if err := db.Raw("SELECT EXISTS (SELECT 1 FROM department_rooms WHERE room_id = ? AND department_id <> ?)", room, department).Scan(&taken).Error; err != nil || taken {
			return false, err
		}
		if s.directory != nil {
			saved, err := s.saveRoomDepartment(ctx, &facilities.RoomDepartmentSaveRequest{RoomId: room, DepartmentId: department})
			if connect.CodeOf(err) == connect.CodeAborted {
				return false, nil
			}
			return saved, err
		}
		return true, db.Exec("INSERT INTO department_rooms(department_id,room_id) VALUES (?,?) ON CONFLICT DO NOTHING", department, room).Error
	}
	if s.directory != nil {
		return s.saveRoomDepartment(ctx, &facilities.RoomDepartmentSaveRequest{RoomId: room, DepartmentId: department, RemoveOnly: true})
	}
	return true, db.Where("department_id = ? AND room_id = ?", department, room).Delete(&DepartmentRoom{}).Error
}

func (s *Storage) ReplaceDepartmentRoom(ctx context.Context, room string, department int32, expected []int32) (bool, error) {
	if s.directory != nil {
		saved, err := s.saveRoomDepartment(ctx, &facilities.RoomDepartmentSaveRequest{RoomId: room, DepartmentId: department, ExpectedDepartmentIds: expected})
		if connect.CodeOf(err) == connect.CodeAborted {
			return false, nil
		}
		return saved, err
	}
	db := s.db.WithContext(ctx)
	var current []int32
	if err := db.Model(&DepartmentRoom{}).Where("room_id = ?", room).Order("department_id").Pluck("department_id", &current).Error; err != nil {
		return false, err
	}
	if (department == 0 && len(current) == 0) || (len(current) == 1 && current[0] == department) {
		return true, nil
	}
	expected = slices.Clone(expected)
	slices.Sort(expected)
	if !slices.Equal(current, expected) {
		return false, nil
	}
	if err := db.Where("room_id = ?", room).Delete(&DepartmentRoom{}).Error; err != nil || department == 0 {
		return err == nil, err
	}
	return true, db.Create(&DepartmentRoom{DepartmentID: department, RoomID: room}).Error
}

func (s *Storage) saveRoomDepartment(ctx context.Context, in *facilities.RoomDepartmentSaveRequest) (bool, error) {
	d := s.directory
	record, err := d.client.RoomDepartmentSave(ctx, signed(in, d.token))
	if err != nil {
		switch connect.CodeOf(err) {
		case connect.CodeNotFound:
			if in.DepartmentId == 0 || in.RemoveOnly {
				return true, nil
			}
		case connect.CodeInvalidArgument:
			return false, err
		}
		return false, directoryError(err)
	}
	return true, s.projectRoom(ctx, record.Msg.Record)
}

func (s *Storage) BindSubject(ctx context.Context, subject string, department int32) (bool, error) {
	result := s.db.WithContext(ctx).Model(&models.Subject{}).Where("id = ? AND department_id IN (0, ?)", subject, department).Update("department_id", department)
	return result.RowsAffected == 1, result.Error
}

func (s *Storage) ReassignSubject(ctx context.Context, subject models.Subject, expectedDepartment *int32, expectedName string) (bool, error) {
	db := s.db.WithContext(ctx)
	var previous models.Subject
	if err := db.Select("id", "name", "department_id").Where("id = ?", subject.ID).Limit(1).Find(&previous).Error; err != nil {
		return false, err
	}
	if expectedName != "" {
		same := previous.Name == subject.Name && previous.DepartmentID == subject.DepartmentID
		expected := previous.Name == expectedName && (expectedDepartment == nil || previous.DepartmentID == *expectedDepartment)
		if previous.ID == "" || !same && !expected {
			return false, nil
		}
	} else if expectedDepartment != nil && previous.DepartmentID != *expectedDepartment && previous.DepartmentID != subject.DepartmentID {
		return false, nil
	}
	transferred := previous.ID != "" && previous.DepartmentID != subject.DepartmentID
	if err := db.Exec(`UPDATE workload_items SET department_id = ?, instructor_id = '', revision = revision + 1
		WHERE subject_id = ? AND deleted_at IS NULL AND (? OR department_id NOT IN (0, ?))`,
		subject.DepartmentID, subject.ID, transferred, subject.DepartmentID).Error; err != nil {
		return false, err
	}
	if err := db.Exec(`WITH updated AS (
		SELECT p.id, jsonb_agg(CASE WHEN line->>'SubjectID' = ? AND
			(? OR COALESCE((line->>'DepartmentID')::integer, 0) NOT IN (0, ?))
			THEN jsonb_set(line - 'InstructorID', '{DepartmentID}', to_jsonb(?::integer)) ELSE line END ORDER BY pos) AS disciplines
		FROM course_plans p CROSS JOIN LATERAL jsonb_array_elements(p.disciplines) WITH ORDINALITY AS d(line,pos)
		WHERE p.deleted_at IS NULL AND p.disciplines @> jsonb_build_array(jsonb_build_object('SubjectID', ?::text))
		GROUP BY p.id
	) UPDATE course_plans p SET disciplines = u.disciplines, revision = p.revision + 1
	FROM updated u WHERE p.id = u.id AND p.disciplines <> u.disciplines`,
		subject.ID, transferred, subject.DepartmentID, subject.DepartmentID, subject.ID).Error; err != nil {
		return false, err
	}
	err := db.Exec(`WITH moved AS (
		UPDATE events SET department_id = ?, department = '', status = ?, instructor_id = '', other_instructors = NULL,
			room_id = NULL, lecture_hall_assigned = false, shared_resources = NULL, meeting_point = '', change_type = 0, revision = revision + 1, updated_at = now()
		WHERE subject_id = ? AND deleted_at IS NULL AND status IN ? AND (? OR department_id NOT IN (0, ?))
		RETURNING id, cycle_id
	), reset_cycles AS (
		UPDATE cycles SET confirmed = false, resources = '{}', revision = revision + 1
		WHERE id IN (SELECT cycle_id FROM moved)
	), released AS (
		DELETE FROM event_rooms USING moved WHERE event_rooms.event_id = moved.id
	) UPDATE changes SET status = ?, reviewer_id = 'schedula', decided_at = now(),
		decision = 'Заявка закрыта при смене кафедры дисциплины' FROM moved
		WHERE changes.event_id = moved.id AND changes.status = ?`,
		subject.DepartmentID, scheduleenum.EventStatus_EVENT_STATUS_DRAFT, subject.ID,
		[]scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED},
		transferred, subject.DepartmentID, scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING).Error
	return err == nil, err
}

const calendarSemester = `CASE WHEN t.academic_year = 0 THEN 0
 WHEN events.date >= make_date(t.academic_year+1, 2, 1) THEN 2 ELSE 1 END`

const eventSemester = `COALESCE((
 SELECT max(cp.semester) FROM workload_charges ch
 JOIN workload_items w ON w.id = ch.workload_id
 JOIN course_plans cp ON cp.id = w.course_plan_id
 WHERE ch.event_id = events.id
), ` + calendarSemester + `)`

func (s *Storage) DepartmentEvents(ctx context.Context, department int32, termID, lessonID string, semester int32) ([]models.Event, error) {
	var rows []models.Event
	query := s.events(ctx).Where(`events.cycle_id IS NULL AND events.department_id = ? AND "Subject".department_id = events.department_id AND events.term_id = ? AND events.status IN ?`, department, termID, []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED})
	if semester != 0 {
		query = query.Joins("JOIN terms t ON t.id = events.term_id").Where(eventSemester+" = ?", semester)
	}
	if lessonID != "" {
		series := s.db.WithContext(ctx).Model(&models.Event{}).Select("series_id").
			Where("id = ? AND department_id = ? AND term_id = ?", lessonID, department, termID)
		query = query.Where("events.id = ? OR events.series_id IN (?, (?))", lessonID, lessonID, series)
	}
	err := query.Find(&rows).Error
	return rows, err
}

func (s *Storage) DepartmentSeriesDates(ctx context.Context, event models.Event) ([]time.Time, error) {
	var dates []time.Time
	err := s.db.WithContext(ctx).Model(&models.Event{}).
		Where("series_id = ? AND department_id = ? AND term_id = ? AND subject_id = ? AND date IS NOT NULL",
			*event.SeriesID, event.DepartmentID, event.TermID, event.SubjectID).
		Where("status IN ?", []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED}).
		Distinct().Order("date").Pluck("date", &dates).Error
	return dates, err
}

func (s *Storage) AssignDepartmentResources(ctx context.Context, events []models.Event, rooms bool) error {
	type assignment struct {
		ID               string              `json:"id"`
		Revision         int32               `json:"revision"`
		InstructorID     string              `json:"instructor_id"`
		OtherInstructors []string            `json:"other_instructors"`
		RoomID           *string             `json:"room_id"`
		MeetingPoint     string              `json:"meeting_point"`
		SharedResources  map[string][]string `json:"shared_resources"`
	}
	rows := make([]assignment, 0, len(events))
	ids := make([]string, 0, len(events))
	var allocations []models.EventRoom
	for _, event := range events {
		rows = append(rows, assignment{ID: event.ID, Revision: event.Revision,
			InstructorID: event.InstructorID, OtherInstructors: event.OtherInstructors,
			RoomID: event.RoomID, MeetingPoint: event.MeetingPoint, SharedResources: event.SharedResources})
		if rooms {
			ids = append(ids, event.ID)
			allocations = append(allocations, event.Allocations...)
		}
	}
	data, err := json.Marshal(rows)
	if err != nil {
		return err
	}
	db := s.db.WithContext(ctx)
	result := db.Exec(`UPDATE events e SET revision = e.revision + 1, updated_at = ?,
		instructor_id = a.instructor_id, other_instructors = a.other_instructors, room_id = a.room_id,
		meeting_point = a.meeting_point, shared_resources = a.shared_resources
		FROM jsonb_to_recordset(?::jsonb) a(id text, revision integer, instructor_id text,
			other_instructors jsonb, room_id text, meeting_point text, shared_resources jsonb)
		WHERE e.id = a.id AND e.deleted_at IS NULL AND e.status = ? AND e.revision = a.revision`,
		time.Now(), string(data), scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != int64(len(rows)) {
		return gorm.ErrRecordNotFound
	}
	if rooms {
		if err := db.Where("event_id IN ?", ids).Delete(&models.EventRoom{}).Error; err != nil {
			return err
		}
	}
	if len(allocations) > 0 {
		return db.Omit("Room").CreateInBatches(&allocations, 500).Error
	}
	return nil
}
