package mdmclient

import (
	"context"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/auth/internal/auth"
	"fesmu/contract/interservice"
	entity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client        serviceconnect.UserServiceClient
	internalToken string
}

func New(client serviceconnect.UserServiceClient, internalToken string) *Client {
	return &Client{client: client, internalToken: internalToken}
}

func (c *Client) MDMUserFetchByID(ctx context.Context, id int64) (*auth.User, error) {
	user, err := c.MDMUserEntityByID(ctx, id)
	if err != nil {
		return nil, err
	}
	return mapUser(user), nil
}

func (c *Client) MDMUserEntityByID(ctx context.Context, id int64) (*entity.User, error) {
	request := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: id})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.UserFetchByID(ctx, request)
	if err != nil {
		return nil, err
	}
	user := response.Msg.GetUser()
	if user == nil {
		return nil, fmt.Errorf("MDM returned no user")
	}
	return user, nil
}

func (c *Client) FindEmployeeByEmail(ctx context.Context, email string) (int64, bool, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return 0, false, nil
	}
	request := connect.NewRequest(&mdmservice.UserSearchRequest{
		Query: email,
		Limit: 50,
	})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.UserSearch(ctx, request)
	if err != nil {
		return 0, false, err
	}
	var match *entity.User
	for _, user := range response.Msg.GetUsers() {
		if !strings.EqualFold(strings.TrimSpace(user.GetEmail()), email) || user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
			continue
		}
		if match != nil {
			return 0, false, fmt.Errorf("multiple active MDM users have email %q", email)
		}
		match = user
	}
	if match == nil {
		return 0, false, nil
	}
	requestEmployee := connect.NewRequest(&mdmservice.EmployeeFetchByUserIDRequest{UserId: match.GetId()})
	interservice.SetInternalServiceToken(requestEmployee.Header(), c.internalToken)
	employee, err := c.client.EmployeeFetchByUserID(ctx, requestEmployee)
	if err != nil {
		return 0, false, err
	}
	return match.GetId(), employee.Msg.GetEmployee() != nil, nil
}

func (c *Client) IsEmployee(ctx context.Context, userID int64) (bool, error) {
	request := connect.NewRequest(&mdmservice.EmployeeFetchByUserIDRequest{UserId: userID})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.EmployeeFetchByUserID(ctx, request)
	if err != nil {
		return false, err
	}
	return response.Msg.GetEmployee() != nil, nil
}

func (c *Client) IsStudent(ctx context.Context, userID int64) (bool, error) {
	request := connect.NewRequest(&mdmservice.StudentFetchByUserIDRequest{UserId: userID})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.StudentFetchByUserID(ctx, request)
	if err != nil {
		return false, err
	}
	return len(response.Msg.GetStudents()) > 0, nil
}

func (c *Client) IsEligibleStudent(ctx context.Context, userID int64) (bool, error) {
	request := connect.NewRequest(&mdmservice.StudentFetchByUserIDRequest{UserId: userID})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.StudentFetchByUserID(ctx, request)
	if err != nil {
		return false, err
	}
	for _, student := range response.Msg.GetStudents() {
		switch student.GetStatus() {
		case mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING,
			mdmenum.UserStudentStatus_USER_STUDENT_STATUS_ACADEMIC_LEAVE,
			mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED:
			return true, nil
		}
	}
	return false, nil
}

func mapUser(user *entity.User) *auth.User {
	roles := make([]string, 0, len(user.GetRoles()))
	for _, role := range user.GetRoles() {
		if role != mdmenum.UserRole_USER_ROLE_UNSPECIFIED {
			roles = append(roles, role.String())
		}
	}
	permissions := make([]string, 0)
	if user.GetPermission() != nil {
		permissions = make([]string, 0, len(user.GetPermission().GetPermissions()))
		for _, permission := range user.GetPermission().GetPermissions() {
			if permission != mdmenum.UserPermission_USER_PERMISSION_UNSPECIFIED {
				permissions = append(permissions, permission.String())
			}
		}
	}
	return &auth.User{ID: user.GetId(), UUID: user.GetUuid(), Email: user.GetEmail(), Active: user.GetStatus() == mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: roles, Permissions: permissions}
}
