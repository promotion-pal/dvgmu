package mdmclient

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"connectrpc.com/connect"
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

func (c *Client) MDMStudentProfileByRecordBook(ctx context.Context, recordBook string) (int64, string, int32, int32, error) {
	if c.internalServiceToken == "" {
		return 0, "", 0, 0, utils.ErrStudentProfileRequired
	}
	request := connect.NewRequest(&mdmservice.StudentFetchByRecordBookRequest{RecordBook: recordBook})
	request.Header().Set("X-Internal-Service-Token", c.internalServiceToken)
	response, err := c.client.StudentFetchByRecordBook(ctx, request)
	if err != nil {
		return 0, "", 0, 0, fmt.Errorf("fetch MDM student by record book: %w", err)
	}
	var matchedUserID int64
	var matchedGroup string
	var facultyCode, course int32
	for _, student := range response.Msg.GetStudents() {
		if student.GetStatus() != enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING ||
			strings.TrimSpace(student.GetRecordBook()) != recordBook {
			continue
		}
		userID := student.GetUserId()
		group := strings.TrimSpace(student.GetGroup())
		studentFaculty, studentCourse := int32(student.GetFacultyCode()), int32(student.GetCourse())
		if matchedUserID != 0 && (matchedUserID != userID || matchedGroup != group || facultyCode != studentFaculty || course != studentCourse) {
			return 0, "", 0, 0, utils.ErrStudentProfileRequired
		}
		matchedUserID = userID
		matchedGroup = group
		facultyCode = studentFaculty
		course = studentCourse
	}
	if matchedUserID <= 0 {
		return 0, "", 0, 0, utils.ErrStudentProfileRequired
	}
	return matchedUserID, matchedGroup, facultyCode, course, nil
}

func (c *Client) addIdentity(header interface{ Set(string, string) }, userID int64) {
	header.Set("X-Authenticated-User-ID", strconv.FormatInt(userID, 10))
	header.Set("X-Gateway-Secret", c.sharedSecret)
}
