package mdmclient

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
	"fesmu/contract/interservice"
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
	if response.Msg.GetUser() == nil {
		return utils.ErrPermissionDenied
	}
	for _, role := range response.Msg.GetUser().GetRoles() {
		if role == enum.UserRole_USER_ROLE_ADMIN {
			return nil
		}
	}
	if response.Msg.GetUser().GetPermission() == nil {
		return utils.ErrPermissionDenied
	}
	for _, permission := range response.Msg.GetUser().GetPermission().GetPermissions() {
		if permission == required {
			return nil
		}
	}
	return utils.ErrPermissionDenied
}

// MDMTeachingSectorIDs resolves the employee's appointments to sectors in the
// seeded teaching department. These IDs define the current-control bank scope.
func (c *Client) MDMTeachingSectorIDs(ctx context.Context, userID int64) ([]int64, error) {
	if userID <= 0 {
		return nil, utils.ErrUserIDRequired
	}
	employeeRequest := connect.NewRequest(&mdmservice.EmployeeFetchByUserIDRequest{UserId: userID})
	c.addIdentity(employeeRequest.Header(), userID)
	employeeResponse, err := c.client.EmployeeFetchByUserID(ctx, employeeRequest)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM employee appointments for user %d: %w", userID, err)
	}
	employee := employeeResponse.Msg.GetEmployee()
	if employee == nil || len(employee.GetAppointments()) == 0 {
		return nil, utils.ErrPermissionDenied
	}
	appointmentPositions := make(map[int64]struct{}, len(employee.GetAppointments()))
	for _, appointment := range employee.GetAppointments() {
		if appointment.GetPositionId() > 0 {
			appointmentPositions[appointment.GetPositionId()] = struct{}{}
		}
	}
	organizationRequest := connect.NewRequest(&mdmservice.EmployeeOrganizationFetchRequest{})
	c.addIdentity(organizationRequest.Header(), userID)
	organizationResponse, err := c.client.EmployeeOrganizationFetch(ctx, organizationRequest)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM employee organization for user %d: %w", userID, err)
	}
	sectorIDs := make(map[int64]struct{})
	for _, department := range organizationResponse.Msg.GetDepartments() {
		if strings.TrimSpace(department.GetName()) != "Образование (кафедры)" {
			continue
		}
		for _, sector := range department.GetSectors() {
			for _, position := range sector.GetPositions() {
				if _, assigned := appointmentPositions[position.GetId()]; assigned && sector.GetId() > 0 {
					sectorIDs[sector.GetId()] = struct{}{}
				}
			}
		}
	}
	if len(sectorIDs) == 0 {
		return nil, utils.ErrPermissionDenied
	}
	result := make([]int64, 0, len(sectorIDs))
	for id := range sectorIDs {
		result = append(result, id)
	}
	sort.Slice(result, func(i, j int) bool { return result[i] < result[j] })
	return result, nil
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
	interservice.SetInternalServiceToken(request.Header(), c.internalServiceToken)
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
	interservice.SetInternalServiceToken(userRequest.Header(), c.internalServiceToken)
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
	if testType == "exam" || testType == "pre_exam" || testType == "gia" {
		permission = enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE
	}
	request := connect.NewRequest(&mdmservice.StudentGroupMembersListRequest{
		Faculty: enum.UserStudentFaculty(faculty), Course: enum.UserStudentCourse(course), GroupCodes: groupCodes,
	})
	c.addIdentity(request.Header(), userID)
	interservice.SetGatewayPermission(request.Header(), permission.String())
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
	interservice.SetGatewayIdentity(header, c.sharedSecret, userID)
}

// MDMTeachingSectors returns the current department directory for administrators.
func (c *Client) MDMTeachingSectors(ctx context.Context, userID int64) (map[int64]string, error) {
	if userID <= 0 {
		return nil, utils.ErrUserIDRequired
	}
	request := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: userID})
	c.addIdentity(request.Header(), userID)
	response, err := c.client.UserFetchByID(ctx, request)
	if err != nil {
		return nil, err
	}
	admin := false
	if user := response.Msg.GetUser(); user != nil {
		for _, role := range user.GetRoles() {
			if role == enum.UserRole_USER_ROLE_ADMIN {
				admin = true
			}
		}
	}
	if !admin {
		return nil, utils.ErrPermissionDenied
	}
	org := connect.NewRequest(&mdmservice.EmployeeOrganizationFetchRequest{})
	c.addIdentity(org.Header(), userID)
	departments, err := c.client.EmployeeOrganizationFetch(ctx, org)
	if err != nil {
		return nil, err
	}
	sectors := make(map[int64]string)
	for _, department := range departments.Msg.GetDepartments() {
		if strings.TrimSpace(department.GetName()) != "Образование (кафедры)" {
			continue
		}
		for _, sector := range department.GetSectors() {
			if sector.GetId() > 0 {
				sectors[sector.GetId()] = sector.GetName()
			}
		}
	}
	return sectors, nil
}
