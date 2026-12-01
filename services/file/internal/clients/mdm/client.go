package mdm

import (
	"context"
	"fmt"
	"strconv"

	"connectrpc.com/connect"
	"fesmu/contract/mdm/entity"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client serviceconnect.UserServiceClient
	secret string
}

func New(client serviceconnect.UserServiceClient, secret string) *Client {
	return &Client{client: client, secret: secret}
}
func (c *Client) UserFull(ctx context.Context, id int64) (*entity.UserFull, error) {
	req := connect.NewRequest(&mdmservice.UserFullFetchByIDRequest{Id: id})
	req.Header().Set("X-Internal-Service-Token", c.secret)
	req.Header().Set("X-Authenticated-User-ID", strconv.FormatInt(id, 10))
	res, err := c.client.UserFullFetchByID(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("fetch MDM UserFull for user_id %d: %w", id, err)
	}
	if res.Msg.GetUserFull() == nil {
		return nil, fmt.Errorf("MDM returned empty UserFull for user_id %d", id)
	}
	return res.Msg.GetUserFull(), nil
}
