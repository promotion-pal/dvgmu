package grpc

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	"fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"
)

type exceptionStore struct {
	service.UserProvider
	service.UserSaver
	admin models.User
	grant models.UserPermission
}

func (s *exceptionStore) UserByUUID(_ context.Context, id string) (*models.User, error) {
	if id != s.admin.UUID {
		return nil, models.ErrUserNotFound
	}
	return &s.admin, nil
}

func (s *exceptionStore) UserPermissionExceptionSave(_ context.Context, grant *models.UserPermission) error {
	grant.CreatedAt = time.Now()
	grant.PermissionID = 7
	s.grant = *grant
	return nil
}

func (s *exceptionStore) UserPermissionExceptionsFetch(context.Context) ([]models.UserPermission, error) {
	return []models.UserPermission{s.grant}, nil
}

func TestPermissionExceptionAdmin(t *testing.T) {
	ctx := t.Context()
	s := &exceptionStore{}
	s.admin = models.User{UUID: "admin", Status: enum.UserStatus_USER_STATUS_ACTIVE}
	handler := UserNewController(service.NewUserService(slog.Default(), s, s, nil, nil, nil, nil, nil), nil, nil, "internal")
	get := connect.NewRequest(&pb.UserPermissionExceptionsFetchRequest{})
	get.Header().Set("X-MDM-Admin-UUID", "admin")
	if _, err := handler.UserPermissionExceptionsFetch(ctx, get); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("untrusted request: %v", err)
	}
	get.Header().Set("Authorization", "Bearer internal")
	if _, err := handler.UserPermissionExceptionsFetch(ctx, get); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("non-admin: %v", err)
	}
	s.admin.Roles = []models.UserRole{{Role: enum.UserRole_USER_ROLE_ADMIN}}
	req := connect.NewRequest(&pb.UserPermissionExceptionSaveRequest{UserId: 42, Permission: " Certificate.Post "})
	req.Header().Set("Authorization", "Bearer internal")
	req.Header().Set("X-MDM-Admin-UUID", "admin")
	for _, reason := range []string{"   ", strings.Repeat("а", 501)} {
		req.Msg.Reason = reason
		if _, err := handler.UserPermissionExceptionSave(ctx, req); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid reason: %v", err)
		}
	}
	req.Msg.Reason = "  Замещение  "
	req.Msg.ExpiresAt = timestamppb.New(time.Now().Add(-time.Hour))
	if _, err := handler.UserPermissionExceptionSave(ctx, req); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("past expiry: %v", err)
	}
	req.Msg.ExpiresAt = timestamppb.New(time.Now().Add(time.Hour))
	if _, err := handler.UserPermissionExceptionSave(ctx, req); err != nil {
		t.Fatal(err)
	}
	res, err := handler.UserPermissionExceptionsFetch(ctx, get)
	if err != nil || len(res.Msg.Exceptions) != 1 {
		t.Fatalf("fetch %v, %v", res, err)
	}
	e := res.Msg.Exceptions[0]
	if e.Id != 7 || e.UserId != 42 || e.Permission != "certificate.post" || e.Reason != "Замещение" || e.GrantedBy != "admin" || e.CreatedAt == nil || !e.ExpiresAt.AsTime().Equal(req.Msg.ExpiresAt.AsTime()) {
		t.Fatalf("unexpected exception: %v", e)
	}
}
