package mdmclient

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	enum "fesmu/contract/mdm/enum"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client               serviceconnect.UserServiceClient
	sharedSecret         string
	internalServiceToken string
}

func New(client serviceconnect.UserServiceClient, sharedSecret, internalServiceToken string) *Client {
	return &Client{client: client, sharedSecret: sharedSecret, internalServiceToken: internalServiceToken}
}

func (c *Client) MDMCheckPermission(ctx context.Context, userID int64, required enum.UserPermission) error {
	if userID <= 0 {
		return utils.ErrUserIDRequired
	}
	request := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: userID})
	c.addIdentity(request.Header(), userID)
	response, err := c.client.UserFetchByID(ctx, request)
	if err != nil {
		return fmt.Errorf("fetch MDM permissions for user %d: %w", userID, err)
	}
	if response.Msg.GetUser() == nil || response.Msg.GetUser().GetPermission() == nil {
		return utils.ErrPermissionDenied
	}
	for _, permission := range response.Msg.GetUser().GetPermission().GetPermissions() {
		if permission == required {
			return nil
		}
	}
	return utils.ErrPermissionDenied
}

func (c *Client) MDMStudentProfile(ctx context.Context, userID int64) (string, int32, int32, error) {
	if userID <= 0 {
		return "", 0, 0, utils.ErrUserIDRequired
	}
	request := connect.NewRequest(&mdmservice.StudentFetchByUserIDRequest{UserId: userID})
	c.addIdentity(request.Header(), userID)
	response, err := c.client.StudentFetchByUserID(ctx, request)
	if err != nil {
		return "", 0, 0, fmt.Errorf("fetch MDM student profile for user %d: %w", userID, err)
	}
	for _, student := range response.Msg.GetStudents() {
		if student.GetStatus() == enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
			return strings.TrimSpace(student.GetGroup()), int32(student.GetFacultyCode()), int32(student.GetCourse()), nil
		}
	}
	return "", 0, 0, utils.ErrStudentProfileRequired
}

func (c *Client) MDMStudentProfileByRecordBook(ctx context.Context, recordBook string) (models.StudentProfile, error) {
	recordBook = strings.TrimSpace(recordBook)
	if c.internalServiceToken == "" {
		return models.StudentProfile{}, utils.ErrStudentProfileRequired
	}
	request := connect.NewRequest(&mdmservice.StudentFetchByRecordBookRequest{RecordBook: recordBook})
	request.Header().Set("X-Internal-Service-Token", c.internalServiceToken)
	response, err := c.client.StudentFetchByRecordBook(ctx, request)
	if err != nil {
		return models.StudentProfile{}, fmt.Errorf("fetch MDM student by record book: %w", err)
	}
	var studentProfile *mdmStudentProfile
	for _, student := range response.Msg.GetStudents() {
		if student.GetStatus() != enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING ||
			strings.TrimSpace(student.GetRecordBook()) != recordBook {
			continue
		}
		candidate := mdmStudentProfile{userID: student.GetUserId(), groupCode: strings.TrimSpace(student.GetGroup()), faculty: strings.TrimSpace(student.GetFaculty()), facultyCode: int32(student.GetFacultyCode()), course: int32(student.GetCourse()), educationForm: educationFormTitle(student.GetEducationForm()), admissionYear: student.GetAdmissionYear(), recordBook: recordBook}
		if studentProfile != nil && (studentProfile.userID != candidate.userID || studentProfile.groupCode != candidate.groupCode || studentProfile.facultyCode != candidate.facultyCode || studentProfile.course != candidate.course) {
			return models.StudentProfile{}, utils.ErrStudentProfileRequired
		}
		studentProfile = &candidate
	}
	if studentProfile == nil || studentProfile.userID <= 0 {
		return models.StudentProfile{}, utils.ErrStudentProfileRequired
	}
	userRequest := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: studentProfile.userID})
	userRequest.Header().Set("X-Internal-Service-Token", c.internalServiceToken)
	userResponse, err := c.client.UserFetchByID(ctx, userRequest)
	if err != nil {
		return models.StudentProfile{}, fmt.Errorf("fetch MDM user for record book: %w", err)
	}
	user := userResponse.Msg.GetUser()
	if user == nil {
		return models.StudentProfile{}, utils.ErrStudentProfileRequired
	}
	return models.StudentProfile{
		UserID:     studentProfile.userID,
		FullName:   strings.TrimSpace(strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")),
		RecordBook: studentProfile.recordBook, GroupCode: studentProfile.groupCode, Faculty: studentProfile.faculty,
		FacultyCode: studentProfile.facultyCode, Course: studentProfile.course,
		EducationForm: studentProfile.educationForm, AdmissionYear: studentProfile.admissionYear,
	}, nil
}

func educationFormTitle(form enum.UserStudentEducationForm) string {
	switch form {
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET:
		return "Бюджет"
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET:
		return "Целевое"
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT:
		return "Контракт"
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA:
		return "Специальная квота"
	default:
		return ""
	}
}

type mdmStudentProfile struct {
	userID        int64
	groupCode     string
	faculty       string
	facultyCode   int32
	course        int32
	educationForm string
	admissionYear int32
	recordBook    string
}

func (c *Client) MDMStudentGroupMembersList(ctx context.Context, userID int64, faculty, course int32, groupCodes []string, testType string) ([]models.StudentGroupMember, error) {
	if userID <= 0 {
		return nil, utils.ErrUserIDRequired
	}
	permission := enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE
	if testType == "exam" {
		permission = enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE
	}
	request := connect.NewRequest(&mdmservice.StudentGroupMembersListRequest{
		Faculty: enum.UserStudentFaculty(faculty), Course: enum.UserStudentCourse(course), GroupCodes: groupCodes,
	})
	c.addIdentity(request.Header(), userID)
	request.Header().Set("X-Authenticated-Permissions", permission.String())
	response, err := c.client.StudentGroupMembersList(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch assigned group roster from MDM: %w", err)
	}
	students := make([]models.StudentGroupMember, 0, len(response.Msg.GetStudents()))
	for _, student := range response.Msg.GetStudents() {
		students = append(students, models.StudentGroupMember{UserID: student.GetUserId(), FullName: strings.TrimSpace(student.GetFullName()), GroupCode: strings.TrimSpace(student.GetGroupCode()), RecordBook: strings.TrimSpace(student.GetRecordBook())})
	}
	return students, nil
}

func (c *Client) addIdentity(header interface{ Set(string, string) }, userID int64) {
	header.Set("X-Authenticated-User-ID", strconv.FormatInt(userID, 10))
	header.Set("X-Gateway-Secret", c.sharedSecret)
}
