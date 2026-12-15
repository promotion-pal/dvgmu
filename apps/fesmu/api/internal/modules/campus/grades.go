package campus

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/faculty"
	"dvgmu/api/internal/modules/campus/identity"
	p "fesmu/contract/fesmu/campus/portal"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
)

func (m *Module) roster(ctx context.Context, q *p.StudentsRequest) ([]*e.UserFull, error) {
	if !can(ctx, "deanery.fetch", "deanery.post") {
		return nil, denied
	}
	u, _ := auth.UserFromContext(ctx)
	scope := faculty.OfDepartments(identity.Profile(ctx).GetDepartments())
	a, err := m.search(ctx, q)
	if err != nil {
		return nil, err
	}
	if len(scope) == 0 || u.HasRole(auth.RoleAdmin) {
		return a, nil
	}
	filtered := a[:0]
	for _, v := range a {
		if scope[faculty.OfProgram(int32(v.Student.FacultyCode))] {
			filtered = append(filtered, v)
		}
	}
	return filtered, nil
}

func (m *Module) Grades(ctx context.Context, r *connect.Request[p.StudentsRequest]) (*connect.Response[p.StudentsResponse], error) {
	a, err := m.roster(ctx, r.Msg)
	if err != nil {
		return nil, err
	}
	byID := map[int64]*e.Student{}
	ids := make([]int64, 0, len(a))
	for _, v := range a {
		byID[v.Student.Id] = v.Student
		ids = append(ids, v.Student.Id)
	}
	var rows []struct {
		StudentID                        int64
		Subject, Teacher, Semester, Note string
		LessonDate                       time.Time
		Grade, Attendance, AbsenceReason int32
	}
	if len(ids) > 0 {
		err = m.db.WithContext(ctx).Table("campus_lessons").Where("student_id IN ?", ids).Order("lesson_date desc,id desc").Find(&rows).Error
		if err != nil {
			return nil, err
		}
	}
	for _, v := range rows {
		s := byID[v.StudentID]
		s.Education = append(s.Education, &e.StudentEducationRecord{Subject: v.Subject, Teacher: v.Teacher, Semester: v.Semester, Note: v.Note, LessonDate: timestamppb.New(v.LessonDate), Grade: v.Grade, Attendance: en.UserStudentAttendanceStatus(v.Attendance), AbsenceReason: en.UserStudentAbsenceReason(v.AbsenceReason)})
	}
	return connect.NewResponse(&p.StudentsResponse{Students: a}), nil
}

func (m *Module) LessonAdd(ctx context.Context, r *connect.Request[p.LessonRequest]) (*connect.Response[p.ProfileResponse], error) {
	if u, ok := auth.UserFromContext(ctx); !ok || !u.HasRole(auth.RoleAdmin) {
		return nil, denied
	}
	l := r.Msg.Lesson
	if l == nil || !l.LessonDate.IsValid() || strings.TrimSpace(l.Subject) == "" || l.Grade != 0 && (l.Grade < 2 || l.Grade > 5) || l.Attendance < 1 || l.Attendance > 4 || l.AbsenceReason < 0 || l.AbsenceReason > 6 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("проверьте параметры занятия"))
	}
	a, err := m.roster(ctx, &p.StudentsRequest{})
	if err != nil {
		return nil, err
	}
	actor, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	for _, v := range a {
		if v.Student.Id == r.Msg.StudentId {
			err = m.db.WithContext(ctx).Exec("INSERT INTO campus_lessons(student_id,subject,teacher,semester,lesson_date,grade,attendance,absence_reason,note,author_id) VALUES(?,?,?,?,?,?,?,?,?,?)", v.Student.Id, l.Subject, l.Teacher, l.Semester, l.LessonDate.AsTime().Format("2006-01-02"), l.Grade, l.Attendance, l.AbsenceReason, l.Note, actor).Error
			if err != nil {
				return nil, err
			}
			return connect.NewResponse(&p.ProfileResponse{Profile: v}), nil
		}
	}
	return nil, denied
}
