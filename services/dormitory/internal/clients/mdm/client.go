package mdmclient

import (
	"context"
	"fmt"

	"connectrpc.com/connect"
	"dvgmu/dormitory/internal/utils"
	"fesmu/contract/interservice"
	mdmentity "fesmu/contract/mdm/entity"
	"fesmu/contract/mdm/enum"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client        serviceconnect.UserServiceClient
	sharedSecret  string
	internalToken string
}

func New(client serviceconnect.UserServiceClient, sharedSecret, internalToken string) *Client {
	return &Client{client: client, sharedSecret: sharedSecret, internalToken: internalToken}
}

func (c *Client) MDMCheckPermission(ctx context.Context, userID int64, required enum.UserPermission) error {
	if userID <= 0 {
		return utils.ErrUserIDRequired
	}
	request := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: userID})
	interservice.SetGatewayIdentity(request.Header(), c.sharedSecret, userID)
	response, err := c.client.UserFetchByID(ctx, request)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound || connect.CodeOf(err) == connect.CodePermissionDenied {
			return utils.ErrPermissionDenied
		}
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

func (c *Client) MDMStudentsByUserID(ctx context.Context, userID int64) ([]*mdmentity.Student, error) {
	request := connect.NewRequest(&mdmservice.StudentFetchByUserIDRequest{UserId: userID})
	interservice.SetGatewayIdentity(request.Header(), c.sharedSecret, userID)
	response, err := c.client.StudentFetchByUserID(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM student profile for user %d: %w", userID, err)
	}
	if len(response.Msg.GetStudents()) == 0 {
		return nil, utils.ErrStudentNotFound
	}
	return response.Msg.GetStudents(), nil
}

func (c *Client) MDMStudentsByRecordBook(ctx context.Context, recordBook string) ([]*mdmentity.Student, error) {
	request := connect.NewRequest(&mdmservice.StudentFetchByRecordBookRequest{RecordBook: recordBook})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.StudentFetchByRecordBook(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM students by record book: %w", err)
	}
	return response.Msg.GetStudents(), nil
}

func (c *Client) MDMUsersSearch(ctx context.Context, query string) ([]*mdmentity.User, error) {
	request := connect.NewRequest(&mdmservice.UserSearchRequest{Query: query, Limit: 20})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.UserSearch(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("search MDM users: %w", err)
	}
	return response.Msg.GetUsers(), nil
}

func (c *Client) MDMUsersFullSearch(ctx context.Context, query string) ([]*mdmentity.UserFull, error) {
	users, err := c.MDMUsersSearch(ctx, query)
	if err != nil {
		return nil, err
	}
	result := make([]*mdmentity.UserFull, 0, len(users))
	for _, user := range users {
		request := connect.NewRequest(&mdmservice.UserFullFetchByIDRequest{Id: user.GetId()})
		interservice.SetInternalServiceToken(request.Header(), c.internalToken)
		response, fetchErr := c.client.UserFullFetchByID(ctx, request)
		if fetchErr != nil {
			return nil, fmt.Errorf("fetch MDM full profile for user %d: %w", user.GetId(), fetchErr)
		}
		if response.Msg.GetUserFull() != nil {
			result = append(result, response.Msg.GetUserFull())
		}
	}
	return result, nil
}

func (c *Client) MDMUsersByIDs(ctx context.Context, userIDs []int64) ([]*mdmentity.User, error) {
	request := connect.NewRequest(&mdmservice.UserFetchByIDsRequest{Ids: userIDs})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.UserFetchByIDs(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM users by IDs: %w", err)
	}
	return response.Msg.GetUsers(), nil
}

func (c *Client) MDMUserFullByID(ctx context.Context, userID int64) (*mdmentity.UserFull, error) {
	request := connect.NewRequest(&mdmservice.UserFullFetchByIDRequest{Id: userID})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.UserFullFetchByID(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM full profile for user %d: %w", userID, err)
	}
	return response.Msg.GetUserFull(), nil
}

func (c *Client) MDMEmployeeDutyPermissionGroups(ctx context.Context) ([]*mdmentity.PermissionGroup, error) {
	request := connect.NewRequest(&mdmservice.PermissionGroupsForEmployeeDutyFetchRequest{})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.PermissionGroupsForEmployeeDutyFetch(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch employee duty permission groups from MDM: %w", err)
	}
	return response.Msg.GetGroups(), nil
}

func (c *Client) MDMAddEmployeeDutyGroupMember(ctx context.Context, userID, groupID, actorUserID, requestID int64) error {
	request := connect.NewRequest(&mdmservice.PermissionGroupMemberAddRequest{
		UserId: userID, GroupId: groupID, ActorUserId: actorUserID, SourceRequestId: requestID,
	})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	if _, err := c.client.PermissionGroupMemberAdd(ctx, request); err != nil {
		return fmt.Errorf("add MDM group %d to user %d for access request %d: %w", groupID, userID, requestID, err)
	}
	return nil
}

func (c *Client) MDMDormitoriesByUserIDs(ctx context.Context, userIDs []int64) ([]*mdmentity.Dormitory, error) {
	request := connect.NewRequest(&mdmservice.DormitoryFetchByUserIDsRequest{UserIds: userIDs})
	interservice.SetInternalServiceToken(request.Header(), c.internalToken)
	response, err := c.client.DormitoryFetchByUserIDs(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM dormitory profiles: %w", err)
	}
	return response.Msg.GetDormitories(), nil
}
