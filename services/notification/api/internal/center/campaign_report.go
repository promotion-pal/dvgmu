package center

import (
	"context"
	"database/sql"
	"slices"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	pb "fesmu/contract/notification/service"
)

func (c *Center) GetReport(ctx context.Context, req *connect.Request[pb.CampaignKey]) (*connect.Response[pb.Report], error) {
	campaign, access, err := c.readCampaign(ctx, req.Msg)
	if err != nil {
		return nil, err
	}
	eventID := campaignEventID(campaign.Id)
	report := &pb.Report{Campaign: campaign}
	var ids []string
	err = c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Keep counters and named acknowledgements on the same publication snapshot.
		row, err := loadCampaign(tx, campaign.AuthorUuid, campaign.Id, campaign.Version, false)
		if err != nil {
			return err
		}
		refreshed, err := row.decode()
		if err != nil {
			return err
		}
		refreshed.Audience, refreshed.SelectedPeople = campaign.Audience, campaign.SelectedPeople
		report.Campaign = refreshed
		report.Delivery, err = deliveryStatus(tx, "portal", eventID)
		if err != nil {
			return err
		}
		report.SkippedCount = row.Processed - report.Delivery.Published
		if row.Status == "cancelled" || row.Status == "failed" {
			report.SkippedCount = row.Planned - report.Delivery.Published
		}
		err = tx.Raw(`SELECT count(read_at), count(acknowledged_at) FROM notifications
          WHERE source='portal' AND event_id=?`, eventID).Row().Scan(&report.ReadCount, &report.AcknowledgedCount)
		if err != nil || !campaign.Content.RequireAck || report.Delivery.Published == 0 {
			return err
		}
		var rows []struct {
			RecipientUUID, FullName string
			AcknowledgedAt          *time.Time
		}
		err = tx.Raw(`SELECT n.recipient_uuid,r.full_name,n.acknowledged_at FROM notifications n
      JOIN campaign_recipients r ON r.campaign_id=? AND r.recipient_uuid=n.recipient_uuid
      WHERE n.source='portal' AND n.event_id=? ORDER BY n.acknowledged_at IS NOT NULL, r.full_name, n.recipient_uuid`,
			campaign.Id, eventID).Scan(&rows).Error
		if err != nil {
			return err
		}
		for _, row := range rows {
			ids = append(ids, row.RecipientUUID)
			report.Acknowledgements = append(report.Acknowledgements, &pb.AckRecord{
				Person:         &pb.Person{Uuid: row.RecipientUUID, Name: row.FullName},
				AcknowledgedAt: inboxUnix(row.AcknowledgedAt),
			})
		}
		return nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	if !access.Global && len(ids) > 0 {
		current, err := c.currentRecipients(ctx, access, &pb.Audience{UserUuids: ids}, ids)
		if err != nil {
			return nil, err
		}
		visible := make(map[string]bool, len(current))
		for _, person := range current {
			visible[person.Uuid] = true
		}
		report.Acknowledgements = slices.DeleteFunc(report.Acknowledgements, func(ack *pb.AckRecord) bool {
			return !visible[ack.Person.Uuid]
		})
	}
	return connect.NewResponse(report), nil
}
