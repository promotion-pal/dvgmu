package center

import (
	"context"
	"errors"
	"net/mail"
	"strings"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

const directoryPageSize = 200

func directoryUnavailable(ctx context.Context) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return connect.NewError(connect.CodeUnavailable, errors.New("справочник получателей временно недоступен"))
}

func (c *Center) activeProfile(ctx context.Context, id string) (*mdmentity.User, error) {
	if c.users == nil {
		return nil, directoryUnavailable(ctx)
	}
	resp, err := c.users.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return nil, nil
		}
		return nil, directoryUnavailable(ctx)
	}
	user := resp.Msg.GetUser()
	if user.GetUuid() != id {
		return nil, directoryUnavailable(ctx)
	}
	if user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, nil
	}
	return user, nil
}

func (c *Center) email(ctx context.Context, uuid string) (string, error) {
	user, err := c.activeProfile(ctx, uuid)
	if err != nil {
		return "", err
	}
	address := strings.TrimSpace(user.GetEmail())
	if address == "" {
		return "", nil
	}
	parsed, err := mail.ParseAddress(address)
	if err != nil || parsed.Address != address {
		return "", nil
	}
	return address, nil
}

func (c *Center) directoryPage(ctx context.Context, q *mdm.UserDirectoryFetchRequest) (*mdm.UserDirectoryFetchResponse, error) {
	if c.directory == nil {
		return nil, directoryUnavailable(ctx)
	}
	q.UserStatus = mdmenum.UserStatus_USER_STATUS_ACTIVE
	if q.Limit == 0 {
		q.Limit = directoryPageSize
	}
	resp, err := c.directory.UserDirectoryFetch(ctx, connect.NewRequest(q))
	if err != nil || resp.Msg.GetProfileKind() != q.ProfileKind {
		return nil, directoryUnavailable(ctx)
	}
	return resp.Msg, nil
}

func (c *Center) walkDirectory(ctx context.Context, q *mdm.UserDirectoryFetchRequest, visit func(*mdm.UserDirectoryEntry)) error {
	for {
		page, err := c.directoryPage(ctx, q)
		if err != nil {
			return err
		}
		for _, u := range page.Users {
			visit(u)
		}
		if page.NextOffset == 0 {
			return nil
		}
		if page.NextOffset <= q.Offset || len(page.Users) == 0 {
			return directoryUnavailable(ctx)
		}
		q.Offset = page.NextOffset
	}
}
