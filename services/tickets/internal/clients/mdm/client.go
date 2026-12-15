package mdmclient

import (
	"context"
	"fmt"
	"strconv"

	"connectrpc.com/connect"
	"dvgmu/tickets/internal/utils"
	enum "fesmu/contract/mdm/enum"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client       serviceconnect.UserServiceClient
	sharedSecret string
}

func New(client serviceconnect.UserServiceClient, sharedSecret string) *Client {
	return &Client{client: client, sharedSecret: sharedSecret}
}

func (c *Client) MDMCheckPermission(ctx context.Context, userID int64, required enum.UserPermission) error {
	if userID <= 0 {
		return utils.ErrUserIDRequired
	}
	request := connect.NewRequest(&mdmservice.UserFetchByIDRequest{Id: userID})
	request.Header().Set("X-Authenticated-User-ID", strconv.FormatInt(userID, 10))
	request.Header().Set("X-Gateway-Secret", c.sharedSecret)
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
