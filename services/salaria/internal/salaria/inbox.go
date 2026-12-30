package salaria

import (
	"context"
	"database/sql"
	"errors"

	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
)

func (m *Module) RunInbox(ctx context.Context) {
	if m == nil || m.db == nil {
		return
	}
	inboxdelivery.Run(ctx, m.db, "salaria", m.alerts)
}

func (m *Module) alerts(ctx context.Context, event inboxdelivery.Event) ([]*pb.PublishRequest, error) {
	msg := &pb.PublishRequest{Kind: pb.InboxKind_INBOX_KIND_PAYSLIP_CORRECTED}
	err := m.db.QueryRowContext(ctx, `SELECT e.owner,e.doc,e.period FROM exchange e
 JOIN current_documents d ON d.doc=e.doc AND d.owner=e.owner AND d.period=e.period
 WHERE e.seq=$1 AND d.active AND (d.exchange_seq<>e.seq OR d.corrected)`, event.Target).Scan(&msg.RecipientUuid, &msg.TargetId, &msg.Period)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return []*pb.PublishRequest{msg}, nil
}
