package access

import (
	"context"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

func (r *ApplicantResolver) DocumentProfile(ctx context.Context, uuid string, needStudent bool) (*mdmentity.UserFull, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return nil, err
	}
	u := profile.User
	out := &mdmentity.UserFull{User: &mdmentity.User{
		LastName: u.LastName, FirstName: u.FirstName, Patronymic: u.Patronymic, Birthday: u.Birthday,
	}}
	// StudentFetch without a positive user ID would return the whole directory.
	if !needStudent || u.Id <= 0 {
		return out, nil
	}
	result, err := r.mdm.StudentFetch(ctx, connect.NewRequest(&mdm.StudentFetchRequest{UserId: u.Id}))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось получить данные об обучении"))
	}
	var selected *mdmentity.Student
	for _, item := range result.Msg.GetStudents() {
		student := item.GetStudent()
		if item.GetUser().GetUuid() != uuid || item.GetUser().GetId() != u.Id || student.GetUserId() != u.Id {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("МДМ вернул несогласованные данные об обучении"))
		}
		switch student.Status {
		case mdmenum.UserStudentStatus_USER_STUDENT_STATUS_UNSPECIFIED,
			mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING,
			mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED,
			mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED:
			if selected != nil {
				return out, nil
			}
			selected = student
		}
	}
	if selected != nil {
		out.Student = &mdmentity.Student{
			Group: selected.Group, RecordBook: selected.RecordBook, Faculty: selected.Faculty,
			AdmissionYear: selected.AdmissionYear, Course: selected.Course, Dean: selected.Dean, EducationForm: selected.EducationForm,
		}
	}
	return out, nil
}

func (r *ApplicantResolver) DocumentEmployee(ctx context.Context, uuid string) (map[string]string, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return nil, err
	}
	u := profile.User
	values := map[string]string{
		"employee.last_name":  u.LastName,
		"employee.first_name": u.FirstName,
		"employee.patronymic": u.GetPatronymic(),
		"employee.full_name":  applicantFromProfile(profile).FullName,
	}
	if r.directory == nil {
		return values, nil
	}
	result, err := r.directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
		UserUuids: []string{uuid}, ProfileKind: "employee", Limit: 1,
	}))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось получить должность сотрудника"))
	}
	users := result.Msg.GetUsers()
	if len(users) == 0 {
		return values, nil
	}
	if len(users) != 1 || users[0].GetUuid() != uuid {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("МДМ вернул несогласованные данные сотрудника"))
	}
	var positions []string
	for _, employee := range users[0].Employees {
		if text := strings.TrimSpace(employee.GetPosition()); text != "" {
			positions = append(positions, text)
		}
	}
	slices.Sort(positions)
	values["employee.position"] = strings.Join(slices.Compact(positions), ", ")
	return values, nil
}
