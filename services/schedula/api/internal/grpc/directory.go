package grpc

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/service"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
)

func studentGroups(ctx context.Context, users mdmconnect.UserServiceClient, userID int64) ([]string, error) {
	response, err := users.StudentFetchByUserID(ctx, connect.NewRequest(&mdm.StudentFetchByUserIDRequest{UserId: userID}))
	if err != nil {
		return nil, directoryUnavailable()
	}
	var groups []string
	for _, student := range response.Msg.GetStudents() {
		if student.GetStatus() != mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
			continue
		}
		group := strings.TrimSpace(student.GetGroup())
		if group != "" && !slices.Contains(groups, group) {
			groups = append(groups, group)
		}
	}
	slices.Sort(groups)
	return groups, nil
}

var recordBookNumber = regexp.MustCompile(`^[0-9]{7}$`)

func enrollmentForAssignment(ctx context.Context, users mdmconnect.UserServiceClient, recordBook, group string) (string, string, error) {
	recordBook, group = strings.TrimSpace(recordBook), strings.TrimSpace(group)
	if !recordBookNumber.MatchString(recordBook) || group == "" {
		return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("укажите группу и семь цифр номера зачётной книжки"))
	}
	response, err := users.StudentFetchByRecordBook(ctx, connect.NewRequest(&mdm.StudentFetchByRecordBookRequest{RecordBook: recordBook}))
	if err != nil {
		return "", "", directoryUnavailable()
	}
	var matchedUserID int64
	var canonical string
	for _, student := range response.Msg.GetStudents() {
		candidate := strings.TrimSpace(student.GetGroup())
		if student.GetStatus() != mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING || !strings.EqualFold(candidate, group) {
			continue
		}
		if matchedUserID != 0 && matchedUserID != student.GetUserId() {
			return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("группа и номер зачётной книжки соответствуют нескольким зачислениям"))
		}
		matchedUserID, canonical = student.GetUserId(), candidate
	}
	if matchedUserID == 0 {
		return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("проверьте группу и номер зачётной книжки: требуется одно действующее зачисление"))
	}
	user, err := users.UserFetchByID(ctx, connect.NewRequest(&mdm.UserFetchByIDRequest{Id: matchedUserID}))
	if err != nil || user.Msg.GetUser().GetUuid() == "" {
		return "", "", directoryUnavailable()
	}
	return user.Msg.GetUser().GetUuid(), canonical, nil
}

func Students(users mdmconnect.UserServiceClient) service.GroupsFetch {
	return func(ctx context.Context) ([]service.Group, error) {
		faculties := []mdmenum.UserStudentFaculty{
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_MEDICAL,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_MEDICAL_BIOCHEMISTRY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_PEDIATRIC,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_DENTISTRY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_PHARMACY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_CLINICAL_PSYCHOLOGY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_SOCIAL_WORK_FULL_TIME,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_SOCIAL_WORK_DISTANCE,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_PHARMACY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_PREVENTIVE_DENTISTRY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_ORTHOPEDIC_DENTISTRY,
			mdmenum.UserStudentFaculty_USER_STUDENT_FACULTY_MGF,
		}
		var result []service.Group
		for _, faculty := range faculties {
			for course := mdmenum.UserStudentCourse_USER_STUDENT_COURSE_FIRST; course <= mdmenum.UserStudentCourse_USER_STUDENT_COURSE_SIXTH; course++ {
				response, err := users.StudentGroupsList(ctx, connect.NewRequest(&mdm.StudentGroupsListRequest{Faculty: faculty, Course: course}))
				if err != nil {
					return nil, directoryUnavailable()
				}
				codes := response.Msg.GetGroups()
				if len(codes) == 0 {
					continue
				}
				members, err := users.StudentGroupMembersList(ctx, connect.NewRequest(&mdm.StudentGroupMembersListRequest{
					Faculty:    faculty,
					Course:     course,
					GroupCodes: codes,
				}))
				if err != nil {
					return nil, directoryUnavailable()
				}
				counts := make(map[string]int32, len(codes))
				for _, member := range members.Msg.GetStudents() {
					counts[strings.ToLower(strings.TrimSpace(member.GetGroupCode()))]++
				}
				for _, group := range codes {
					if strings.TrimSpace(group) != "" {
						code := strings.TrimSpace(group)
						result = append(result, service.Group{Code: code, Course: int32(course), Count: counts[strings.ToLower(code)], Faculty: int32(faculty)})
					}
				}
			}
		}
		slices.SortFunc(result, func(a, b service.Group) int { return strings.Compare(a.Code, b.Code) })
		return result, nil
	}
}

func reviewFaculty(program int32) int32 {
	switch program {
	case 10, 20, 30, 40, 71:
		return program
	case 11:
		return 40
	case 55, 56, 57:
		return 71
	default:
		return 0
	}
}
