package salaria

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	entity "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

func TestActiveIdentityReturnsVerifiedMDMProfile(t *testing.T) {
	const id = "77c4cf1e-f6d5-43b8-8b9c-12263e54665d"
	patronymic := "Петрович"
	r := request{
		ctx: context.Background(),
		lookup: func(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
			if req.Msg.GetUuid() != id {
				t.Fatalf("lookup UUID = %q, want %q", req.Msg.GetUuid(), id)
			}
			return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: &entity.User{
				Uuid: id, Status: en.UserStatus_USER_STATUS_ACTIVE,
				Roles:    []en.UserRole{en.UserRole_USER_ROLE_ADMIN},
				LastName: "Иванов", FirstName: "Иван", Patronymic: &patronymic,
			}}), nil
		},
	}

	roles, name, err := r.activeIdentity(id)
	if err != nil {
		t.Fatalf("activeIdentity() error = %v", err)
	}
	if name != "Иванов Иван Петрович" {
		t.Fatalf("name = %q, want %q", name, "Иванов Иван Петрович")
	}
	if len(roles) != 1 || roles[0] != en.UserRole_USER_ROLE_ADMIN {
		t.Fatalf("roles = %v, want active ADMIN role", roles)
	}
}

func TestActiveIdentityRejectsInactiveMDMProfile(t *testing.T) {
	const id = "77c4cf1e-f6d5-43b8-8b9c-12263e54665d"
	r := request{
		ctx: context.Background(),
		lookup: func(context.Context, *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
			return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: &entity.User{
				Uuid: id, Status: en.UserStatus_USER_STATUS_INACTIVE,
				Roles: []en.UserRole{en.UserRole_USER_ROLE_ADMIN},
			}}), nil
		},
	}

	if _, _, err := r.activeIdentity(id); !errors.Is(err, denied) {
		t.Fatalf("activeIdentity() error = %v, want denied", err)
	}
}
