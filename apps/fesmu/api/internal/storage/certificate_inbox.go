package storage

import (
	"context"
	"strings"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
)

// Resolve from the journal, independently of delivery of the linked Tasks row.
func (s *CertificateStorage) CertificateAlerts(ctx context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	var user string
	if strings.HasPrefix(event.Key, "refused:") {
		err := s.db.WithContext(ctx).Raw(`SELECT t.author::text FROM certificate_orders o JOIN certificate_tasks t ON t.order_id=o.id
 WHERE o.id=? AND o.status=?`, event.Target, statusCancelled).Scan(&user).Error
		if err != nil || user == "" {
			return nil, err
		}
		return []*pb.PublishRequest{{RecipientUuid: user, Kind: pb.InboxKind_INBOX_KIND_CERTIFICATE_REFUSED, TargetId: event.Target}}, nil
	}
	err := s.db.WithContext(ctx).Raw(`SELECT t.author::text FROM certificate_orders o JOIN certificate_tasks t ON t.order_id=o.id
 WHERE o.id=? AND o.status=? AND o.delivery_method='paper' AND o.issued_at IS NULL
 AND ( ? OR now() < ((o.ready_at AT TIME ZONE 'Asia/Vladivostok')+interval '3 days') AT TIME ZONE 'Asia/Vladivostok')`,
		event.Target, statusReady, strings.HasPrefix(event.Key, "reminder:")).Scan(&user).Error
	if err != nil || user == "" {
		return nil, err
	}
	kind := pb.InboxKind_INBOX_KIND_CERTIFICATE_READY
	if strings.HasPrefix(event.Key, "reminder:") {
		kind = pb.InboxKind_INBOX_KIND_CERTIFICATE_REMINDER
	}
	return []*pb.PublishRequest{{RecipientUuid: user, Kind: kind, TargetId: event.Target}}, nil
}
