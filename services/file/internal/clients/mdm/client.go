package mdm

import (
	"context"
	"fmt"
	"net/http"
	"strconv"

	"connectrpc.com/connect"
	"fesmu/contract/mdm/entity"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Client struct {
	client        serviceconnect.UserServiceClient
	secret        string
	gatewaySecret string
}

func New(client serviceconnect.UserServiceClient, secret string, gatewaySecrets ...string) *Client {
	var gatewaySecret string
	if len(gatewaySecrets) > 0 {
		gatewaySecret = gatewaySecrets[0]
	}
	return &Client{client: client, secret: secret, gatewaySecret: gatewaySecret}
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

func (c *Client) UserSearch(ctx context.Context, query string) ([]*entity.User, error) {
	req := connect.NewRequest(&mdmservice.UserSearchRequest{Query: query, Limit: 10})
	c.setInternalHeaders(req.Header())
	res, err := c.client.UserSearch(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("search MDM users: %w", err)
	}
	return res.Msg.GetUsers(), nil
}

func (c *Client) UserCreate(ctx context.Context, actorID int64, body *mdmservice.UserCreateRequest) (*entity.User, error) {
	req := connect.NewRequest(body)
	c.setAdminHeaders(req.Header(), actorID)
	res, err := c.client.UserCreate(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("create MDM user: %w", err)
	}
	return res.Msg.GetUser(), nil
}

func (c *Client) StudentFetchByRecordBook(ctx context.Context, recordBook string) ([]*entity.Student, error) {
	req := connect.NewRequest(&mdmservice.StudentFetchByRecordBookRequest{RecordBook: recordBook})
	c.setInternalHeaders(req.Header())
	res, err := c.client.StudentFetchByRecordBook(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("search MDM student by record book: %w", err)
	}
	return res.Msg.GetStudents(), nil
}

func (c *Client) StudentUpsert(ctx context.Context, actorID int64, body *mdmservice.StudentUpsertRequest) (*entity.Student, error) {
	req := connect.NewRequest(body)
	c.setAdminHeaders(req.Header(), actorID)
	res, err := c.client.StudentUpsert(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("upsert MDM student: %w", err)
	}
	return res.Msg.GetStudent(), nil
}

func (c *Client) EmployeeUpsert(ctx context.Context, actorID int64, body *mdmservice.EmployeeUpsertRequest) (*entity.Employee, error) {
	req := connect.NewRequest(body)
	c.setAdminHeaders(req.Header(), actorID)
	res, err := c.client.EmployeeUpsert(ctx, req)
	if err != nil {
		return nil, fmt.Errorf("upsert MDM employee: %w", err)
	}
	return res.Msg.GetEmployee(), nil
}

func (c *Client) setInternalHeaders(headers http.Header) {
	headers.Set("X-Internal-Service-Token", c.secret)
	headers.Set("X-Authenticated-User-ID", "1")
}

func (c *Client) setAdminHeaders(headers http.Header, actorID int64) {
	headers.Set("X-Gateway-Secret", c.gatewaySecret)
	headers.Set("X-Authenticated-User-ID", strconv.FormatInt(actorID, 10))
	headers.Set("X-Authenticated-Roles", "USER_ROLE_ADMIN")
}
