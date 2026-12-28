package access

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

func (r *ApplicantResolver) DocumentProfile(ctx context.Context, uuid string, needStudent bool) (*mdmentity.UserFull, error) {
	user, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return nil, err
	}
	out := &mdmentity.UserFull{User: &mdmentity.User{LastName: user.GetLastName(), FirstName: user.GetFirstName(), Patronymic: user.Patronymic, Birthday: user.Birthday}}
	if !needStudent || user.GetId() <= 0 {
		return out, nil
	}
	result, err := r.mdm.StudentFetchByUserID(ctx, connect.NewRequest(&mdm.StudentFetchByUserIDRequest{UserId: user.GetId()}))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось получить данные об обучении"))
	}
	var selected *mdmentity.Student
	for _, student := range result.Msg.GetStudents() {
		if student.GetUserId() != user.GetId() {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("МДМ вернул несогласованные данные об обучении"))
		}
		switch student.GetStatus() {
		case mdmenum.UserStudentStatus_USER_STUDENT_STATUS_UNSPECIFIED, mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED, mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED:
			if selected != nil {
				return out, nil
			}
			selected = student
		}
	}
	if selected != nil {
		out.Student = &mdmentity.Student{Group: selected.Group, RecordBook: selected.RecordBook, Faculty: selected.Faculty, AdmissionYear: selected.AdmissionYear, Course: selected.Course, Dean: selected.Dean, EducationForm: selected.EducationForm}
	}
	return out, nil
}

func (r *ApplicantResolver) DocumentEmployee(ctx context.Context, uuid string) (map[string]string, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return nil, err
	}
	values := map[string]string{"employee.last_name": profile.GetLastName(), "employee.first_name": profile.GetFirstName(), "employee.patronymic": profile.GetPatronymic(), "employee.full_name": applicantFromProfile(profile).FullName}
	if profile.GetId() <= 0 {
		return values, nil
	}
	return values, nil
}
