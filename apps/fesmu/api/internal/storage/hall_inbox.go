package storage

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	"fesmu/contract/inboxdelivery"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mc "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/notification/service"
	"github.com/google/uuid"
)

func hallModeratorLookup(client *http.Client, url string) func(context.Context, string) (bool, error) {
	service := mc.NewUserServiceClient(client, strings.TrimRight(url, "/"), connect.WithProtoJSON())
	return func(ctx context.Context, id string) (bool, error) {
		res, err := service.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
		if connect.CodeOf(err) == connect.CodeNotFound {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		u := res.Msg.GetUser()
		if u.GetUuid() != id || u.GetStatus() != en.UserStatus_USER_STATUS_ACTIVE {
			return false, nil
		}
		return slices.Contains(u.GetRoles(), en.UserRole_USER_ROLE_ADMIN) || slices.Contains(res.Msg.GetEffectivePermissions(), auth.Perm(auth.SectionHalls, auth.ActionPost)), nil
	}
}

func (s *HallStorage) HallAlerts(ctx context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	var b struct {
		HallID                           int64
		ApplicantID, CancelledBy, Status string
	}
	action, _, _ := strings.Cut(event.Key, ":")
	err := s.db.WithContext(ctx).Raw(`SELECT hall_id,applicant_id,coalesce(cancelled_by,'') AS cancelled_by,status
 FROM hall_bookings b WHERE b.id=? AND (b.status=? OR
 (?='CONFLICT' AND b.status IN ('APPROVED','') AND EXISTS
 (SELECT 1 FROM hall_schedule_conflicts c WHERE c.booking_id=b.id AND c.decision IS NULL AND 'CONFLICT:'||c.id=?)))`, event.Target, action, action, event.Key).Scan(&b).Error
	if err != nil || b.HallID == 0 {
		return nil, err
	}
	msg := func(id string, kind pb.InboxKind) *pb.PublishRequest {
		return &pb.PublishRequest{RecipientUuid: id, Kind: kind, TargetId: event.Target}
	}
	applicant := func(kind pb.InboxKind) []*pb.PublishRequest {
		if uuid.Validate(b.ApplicantID) != nil {
			return nil
		}
		return []*pb.PublishRequest{msg(b.ApplicantID, kind)}
	}
	var kind pb.InboxKind
	switch action {
	case "APPROVED":
		return applicant(pb.InboxKind_INBOX_KIND_HALL_APPROVED), nil
	case "REJECTED":
		return applicant(pb.InboxKind_INBOX_KIND_HALL_REJECTED), nil
	case "CANCELLED":
		if b.CancelledBy == "" || b.CancelledBy != b.ApplicantID {
			return applicant(pb.InboxKind_INBOX_KIND_HALL_CANCELLED), nil
		}
		kind = pb.InboxKind_INBOX_KIND_HALL_WITHDRAWN
	case "PENDING":
		kind = pb.InboxKind_INBOX_KIND_HALL_PENDING
	case "CONFLICT":
		kind = pb.InboxKind_INBOX_KIND_HALL_CONFLICT
	default:
		return nil, nil
	}
	cfg, err := s.Settings(ctx)
	if err != nil {
		return nil, err
	}
	rules := HallRulesFor(cfg, b.HallID)
	ids := slices.Clone(rules.Reviewers)
	for _, group := range rules.ReviewerGroups {
		if s.members == nil {
			return nil, errors.New("hall groups unavailable")
		}
		users, err := s.members(ctx, group)
		if err != nil {
			return nil, err
		}
		ids = append(ids, users...)
	}
	slices.Sort(ids)
	var alerts []*pb.PublishRequest
	for _, id := range slices.Compact(ids) {
		if uuid.Validate(id) != nil || (action == "CANCELLED" && id == b.CancelledBy) {
			continue
		}
		if s.canModerate == nil {
			return nil, errors.New("hall permissions unavailable")
		}
		ok, err := s.canModerate(ctx, id)
		if err != nil {
			return nil, err
		}
		if ok {
			alerts = append(alerts, msg(id, kind))
		}
	}
	return alerts, nil
}
