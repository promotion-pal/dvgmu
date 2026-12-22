package center

import (
	"context"
	"crypto/rand"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	pb "fesmu/contract/notification/service"
)

type campaignRow struct {
	ID                               int64
	AuthorUUID                       string
	Version                          int32
	Status                           string
	Content, Audience                []byte
	CorrectionOf                     *int64
	PreviewToken                     string
	Planned, Processed               int32
	CreatedAt, UpdatedAt             time.Time
	ScheduledAt, FinishedAt, RetryAt *time.Time
	Attempts                         int
	LastError                        string
}

func (campaignRow) TableName() string { return "campaigns" }

type campaignRecipient struct {
	CampaignID    int64
	RecipientUUID string
	FullName      string
}

func (row *campaignRow) decode() (*pb.Campaign, error) {
	m := &pb.Campaign{
		Id: row.ID, AuthorUuid: row.AuthorUUID, Version: row.Version, Status: row.Status, RecipientCount: row.Planned,
		CreatedAt: row.CreatedAt.Unix(), UpdatedAt: row.UpdatedAt.Unix(), LastError: row.LastError,
		Content: new(pb.Content), Audience: new(pb.Audience),
	}
	if row.CorrectionOf != nil {
		m.CorrectionOf = *row.CorrectionOf
	}
	if row.ScheduledAt != nil {
		m.ScheduledAt = row.ScheduledAt.Unix()
	}
	if row.FinishedAt != nil && row.Status == "sent" {
		m.SentAt = row.FinishedAt.Unix()
	}
	if err := proto.Unmarshal(row.Content, m.Content); err != nil {
		return nil, err
	}
	if err := proto.Unmarshal(row.Audience, m.Audience); err != nil {
		return nil, err
	}
	return m, nil
}

func campaignError(code connect.Code, msg string) error {
	return connect.NewError(code, errors.New(msg))
}

func (c *Center) campaignAccess(ctx context.Context, uuid string) (*pb.Access, error) {
	access, err := c.access(ctx, uuid)
	if err != nil {
		return nil, err
	}
	if !audienceAvailable(access) {
		return nil, campaignError(connect.CodePermissionDenied, "Нет права на рассылки")
	}
	return access, nil
}

func loadCampaign(db *gorm.DB, owner string, id int64, version int32, lock bool) (*campaignRow, error) {
	var row campaignRow
	if lock {
		db = db.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	err := db.Where("author_uuid=? AND id=?", owner, id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, campaignError(connect.CodeNotFound, "Рассылка не найдена")
	}
	if err != nil {
		return nil, err
	}
	if (lock || version != 0) && row.Version != version {
		return nil, campaignError(connect.CodeAborted, "Рассылка изменена. Обновите страницу")
	}
	return &row, nil
}

func (c *Center) SaveDraft(ctx context.Context, req *connect.Request[pb.Campaign]) (*connect.Response[pb.Campaign], error) {
	owner := userID(ctx)
	access, err := c.campaignAccess(ctx, owner)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	content := m.GetContent()
	if strings.TrimSpace(content.GetTitle()) == "" || utf8.RuneCountInString(content.Title) > 160 ||
		utf8.RuneCountInString(content.Body) > 8000 || utf8.RuneCountInString(content.ActionLabel) > 64 || utf8.RuneCountInString(content.ActionPath) > 1024 {
		return nil, campaignError(connect.CodeInvalidArgument, "Укажите заголовок и проверьте длину полей")
	}
	content = proto.CloneOf(content)
	content.Category = "announcements"
	content.Title = strings.TrimSpace(content.Title)
	audience := m.GetAudience()
	if audience == nil {
		audience = new(pb.Audience)
	}
	if err := validateAudience(access, audience); err != nil {
		return nil, err
	}
	if len(audience.UserUuids) > 0 {
		if _, err = c.recipients(ctx, access, &pb.Audience{UserUuids: audience.UserUuids}); err != nil {
			return nil, err
		}
	}
	body, err := proto.Marshal(content)
	if err != nil {
		return nil, err
	}
	filters, err := proto.Marshal(audience)
	if err != nil {
		return nil, err
	}
	row := &campaignRow{AuthorUUID: owner, Content: body, Audience: filters, Version: 1, Status: "draft"}
	err = c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if m.Id == 0 {
			if m.CorrectionOf != 0 {
				original, err := loadCampaign(tx, owner, m.CorrectionOf, 0, false)
				if err != nil {
					return err
				}
				if original.Processed == 0 || (original.Status != "sent" && original.Status != "cancelled" && original.Status != "failed") {
					return campaignError(connect.CodeFailedPrecondition, "Исправление доступно только после отправки")
				}
				row.CorrectionOf = &original.ID
			}
			return tx.Create(row).Error
		}
		prev, err := loadCampaign(tx, owner, m.Id, m.Version, true)
		if err != nil {
			return err
		}
		if prev.Status != "draft" && prev.Status != "scheduled" {
			return campaignError(connect.CodeFailedPrecondition, "Редактировать можно только черновик или запланированную рассылку")
		}
		if m.Status != prev.Status && !(m.Status == "" && prev.Status == "draft") {
			return campaignError(connect.CodeAborted, "Статус рассылки изменился. Обновите страницу")
		}
		if err = tx.Where("campaign_id=?", prev.ID).Delete(&campaignRecipient{}).Error; err != nil {
			return err
		}
		row.ID, row.Version, row.CreatedAt, row.CorrectionOf = prev.ID, prev.Version+1, prev.CreatedAt, prev.CorrectionOf
		return tx.Model(row).Select("*").Updates(row).Error
	})
	if err != nil {
		return nil, err
	}
	return campaignResponse(row)
}

func campaignResponse(row *campaignRow) (*connect.Response[pb.Campaign], error) {
	m, err := row.decode()
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(m), nil
}

func (c *Center) ListCampaigns(ctx context.Context, req *connect.Request[pb.CampaignQuery]) (*connect.Response[pb.CampaignPage], error) {
	owner := userID(ctx)
	if _, err := c.campaignAccess(ctx, owner); err != nil {
		return nil, err
	}
	limit := int(req.Msg.Limit)
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	q := c.db.WithContext(ctx).Where("author_uuid=?", owner)
	if req.Msg.BeforeId > 0 {
		q = q.Where("id<?", req.Msg.BeforeId)
	}
	var rows []campaignRow
	if err := q.Omit("audience", "preview_token").Order("id DESC").Limit(limit + 1).Find(&rows).Error; err != nil {
		return nil, err
	}
	page := &pb.CampaignPage{}
	if len(rows) > limit {
		rows = rows[:limit]
		page.NextBeforeId = rows[limit-1].ID
	}
	for _, row := range rows {
		item, err := row.decode()
		if err != nil {
			return nil, err
		}
		item.Audience = nil
		page.Items = append(page.Items, item)
	}
	return connect.NewResponse(page), nil
}

func (c *Center) GetCampaign(ctx context.Context, req *connect.Request[pb.CampaignKey]) (*connect.Response[pb.Campaign], error) {
	m, _, err := c.readCampaign(ctx, req.Msg)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(m), nil
}

func (c *Center) readCampaign(ctx context.Context, key *pb.CampaignKey) (*pb.Campaign, *pb.Access, error) {
	owner := userID(ctx)
	access, err := c.campaignAccess(ctx, owner)
	if err != nil {
		return nil, nil, err
	}
	row, err := loadCampaign(c.db.WithContext(ctx), owner, key.Id, key.Version, false)
	if err != nil {
		return nil, nil, err
	}
	m, err := row.decode()
	if err != nil {
		return nil, nil, err
	}
	if err := validateAudience(access, m.Audience); err != nil {
		return nil, nil, err
	}
	if len(m.Audience.UserUuids) > 0 {
		m.SelectedPeople, err = c.selectRecipients(ctx, access, &pb.Audience{UserUuids: m.Audience.UserUuids}, nil, !access.Global)
		if err != nil {
			return nil, nil, err
		}
		m.Audience.UserUuids = nil
		for _, person := range m.SelectedPeople {
			m.Audience.UserUuids = append(m.Audience.UserUuids, person.Uuid)
		}
	}
	return m, access, nil
}

func validateSchedule(content *pb.Content, at int64) error {
	if err := validateContent(content); err != nil {
		return err
	}
	if (content.ExpiresAt != 0 && content.ExpiresAt <= at) || (content.DueAt != 0 && content.DueAt <= at) {
		return campaignError(connect.CodeInvalidArgument, "Сроки должны быть позже времени отправки")
	}
	return nil
}

func (c *Center) PreviewCampaign(ctx context.Context, req *connect.Request[pb.CampaignKey]) (*connect.Response[pb.Preview], error) {
	owner := userID(ctx)
	access, err := c.campaignAccess(ctx, owner)
	if err != nil {
		return nil, err
	}
	db := c.db.WithContext(ctx)
	key := req.Msg
	row, err := loadCampaign(db, owner, key.Id, key.Version, false)
	if err != nil {
		return nil, err
	}
	if row.Status != "draft" || key.Version != row.Version {
		return nil, campaignError(connect.CodeFailedPrecondition, "Сохраните актуальный черновик")
	}
	m, err := row.decode()
	if err != nil {
		return nil, err
	}
	if err := validateSchedule(m.Content, time.Now().Unix()); err != nil {
		return nil, err
	}
	people, err := c.recipients(ctx, access, m.Audience)
	if err != nil {
		return nil, err
	}
	if len(people) == 0 {
		return nil, campaignError(connect.CodeInvalidArgument, "Нет активных получателей")
	}
	snapshot := make([]campaignRecipient, 0, len(people))
	for _, p := range people {
		snapshot = append(snapshot, campaignRecipient{CampaignID: m.Id, RecipientUUID: p.Uuid, FullName: p.Name})
	}
	preview := &pb.Preview{Token: rand.Text(), RecipientCount: int32(len(people)), Sample: people[:min(len(people), 5)]}
	preview.EmailSubject, preview.EmailBody = emailPreview(m.Content.Important, m.Content.RequireAck)
	err = db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&campaignRow{}).Where("author_uuid=? AND id=? AND version=? AND status='draft'", owner, m.Id, m.Version).
			Updates(map[string]any{"preview_token": preview.Token, "planned": preview.RecipientCount})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return campaignError(connect.CodeAborted, "Черновик изменён, обновите предпросмотр")
		}
		if err := tx.Where("campaign_id=?", m.Id).Delete(&campaignRecipient{}).Error; err != nil {
			return err
		}
		return tx.CreateInBatches(&snapshot, 500).Error
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(preview), nil
}

func (c *Center) LaunchCampaign(ctx context.Context, req *connect.Request[pb.Launch]) (*connect.Response[pb.Campaign], error) {
	input := req.Msg
	owner := userID(ctx)
	_, _, err := c.readCampaign(ctx, &pb.CampaignKey{Id: input.Id, Version: input.Version})
	if err != nil {
		return nil, err
	}
	var row *campaignRow
	err = c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		row, err = loadCampaign(tx, owner, input.Id, input.Version, true)
		if err != nil {
			return err
		}
		if input.Token == "" || input.Token != row.PreviewToken || row.Planned == 0 {
			return campaignError(connect.CodeFailedPrecondition, "Обновите предпросмотр перед отправкой")
		}
		if row.Status != "draft" {
			return nil
		}
		m, err := row.decode()
		if err != nil {
			return err
		}
		// The worker compares retry_at to the database clock.
		var at time.Time
		if err := tx.Raw("SELECT now()").Row().Scan(&at); err != nil {
			return err
		}
		if input.ScheduledAt != 0 {
			if input.ScheduledAt <= at.Unix() || input.ScheduledAt > 253402300799 {
				return campaignError(connect.CodeInvalidArgument, "Выберите время отправки в будущем")
			}
			at = time.Unix(input.ScheduledAt, 0)
		}
		if err := validateSchedule(m.Content, at.Unix()); err != nil {
			return err
		}
		row.Status, row.ScheduledAt, row.RetryAt = "scheduled", &at, &at
		return tx.Model(row).Select("status", "scheduled_at", "retry_at", "updated_at").Updates(row).Error
	})
	if err != nil {
		return nil, err
	}
	return campaignResponse(row)
}

func (c *Center) CancelCampaign(ctx context.Context, req *connect.Request[pb.CampaignKey]) (*connect.Response[pb.Campaign], error) {
	owner := userID(ctx)
	if _, _, err := c.readCampaign(ctx, req.Msg); err != nil {
		return nil, err
	}
	var row *campaignRow
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		row, err = loadCampaign(tx, owner, req.Msg.Id, req.Msg.Version, true)
		if err != nil {
			return err
		}
		if row.Status == "cancelled" {
			return nil
		}
		res := stopCampaignEmail(tx, row.ID, "campaign_cancelled")
		if res.Error != nil {
			return res.Error
		}
		if (row.Status == "failed" || row.Status == "sent") && res.RowsAffected == 0 {
			return campaignError(connect.CodeFailedPrecondition, "Рассылка завершена")
		}
		now := time.Now()
		row.Status, row.FinishedAt, row.RetryAt, row.LastError, row.PreviewToken = "cancelled", &now, nil, "", ""
		return tx.Model(row).Select("status", "finished_at", "retry_at", "last_error", "preview_token", "updated_at").Updates(row).Error
	})
	if err != nil {
		return nil, err
	}
	return campaignResponse(row)
}
