package center

import (
	"context"
	"encoding/json"
	"slices"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
	"gorm.io/gorm"
)

func (c *Center) emailEnabled(ctx context.Context, uuid, category string) (bool, error) {
	var enabled bool
	err := c.db.WithContext(ctx).Raw("SELECT EXISTS(SELECT 1 FROM notification_preferences WHERE recipient_uuid=? AND category=? AND email_enabled)", uuid, category).Row().Scan(&enabled)
	return enabled, err
}

func (c *Center) preferences(db *gorm.DB, user string) (*pb.Preferences, error) {
	prefs := &pb.Preferences{AvailableCategories: append([]string{"announcements"}, c.categories...)}
	err := db.Table("notification_preferences").Where("recipient_uuid=? AND email_enabled", user).Order("category").Pluck("category", &prefs.EmailCategories).Error
	if err != nil {
		return nil, err
	}
	prefs.AvailableCategories = append(prefs.AvailableCategories, prefs.EmailCategories...)
	var portal struct {
		ManualRead      bool
		MutedCategories []string `gorm:"serializer:json"`
	}
	if err := db.Table("notification_portal_preferences").Where("recipient_uuid=?", user).Find(&portal).Error; err != nil {
		return nil, err
	}
	prefs.Portal = &pb.PortalPreferences{ManualRead: portal.ManualRead, MutedCategories: portal.MutedCategories}
	prefs.AvailableCategories = append(prefs.AvailableCategories, portal.MutedCategories...)
	var history []struct{ Category, Source string }
	err = db.Table("notifications").Where("recipient_uuid=?", user).Distinct("category", "source").Scan(&history).Error
	if err != nil {
		return nil, err
	}
	for _, h := range history {
		prefs.AvailableCategories = append(prefs.AvailableCategories, h.Category)
		prefs.Sources = append(prefs.Sources, h.Source)
	}
	slices.Sort(prefs.AvailableCategories)
	prefs.AvailableCategories = slices.Compact(prefs.AvailableCategories)
	slices.Sort(prefs.Sources)
	prefs.Sources = slices.Compact(prefs.Sources)
	return prefs, nil
}

func (c *Center) GetPreferences(ctx context.Context, _ *connect.Request[pb.Empty]) (*connect.Response[pb.Preferences], error) {
	prefs, err := c.preferences(c.db.WithContext(ctx), userID(ctx))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(prefs), nil
}

func selectedCategories(selected, available []string) ([]string, error) {
	categories := append([]string{}, selected...)
	slices.Sort(categories)
	categories = slices.Compact(categories)
	for _, category := range categories {
		if _, ok := slices.BinarySearch(available, category); !ok {
			return nil, inboxInvalid("недоступная категория уведомлений")
		}
	}
	return categories, nil
}

func (c *Center) UpdatePreferences(ctx context.Context, req *connect.Request[pb.Preferences]) (*connect.Response[pb.Preferences], error) {
	user := userID(ctx)
	var out *pb.Preferences
	err := c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 1))", user).Error; err != nil {
			return err
		}
		prefs, err := c.preferences(tx, user)
		if err != nil {
			return err
		}
		categories, err := selectedCategories(req.Msg.EmailCategories, prefs.AvailableCategories)
		if err != nil {
			return err
		}
		if portal := req.Msg.Portal; portal != nil {
			muted, err := selectedCategories(portal.MutedCategories, prefs.AvailableCategories)
			if err != nil {
				return err
			}
			raw, err := json.Marshal(muted)
			if err != nil {
				return err
			}
			if err := tx.Exec(`INSERT INTO notification_portal_preferences (recipient_uuid,muted_categories,manual_read)
                VALUES (?,?::jsonb,?) ON CONFLICT (recipient_uuid) DO UPDATE SET
                muted_categories=excluded.muted_categories,manual_read=excluded.manual_read`, user, string(raw), portal.ManualRead).Error; err != nil {
				return err
			}
			prefs.Portal = &pb.PortalPreferences{MutedCategories: muted, ManualRead: portal.ManualRead}
		}
		if err = tx.Exec("DELETE FROM notification_preferences WHERE recipient_uuid=?", user).Error; err != nil {
			return err
		}
		for _, category := range categories {
			if err = tx.Exec("INSERT INTO notification_preferences(recipient_uuid,category,email_enabled) VALUES (?,?,true)", user, category).Error; err != nil {
				return err
			}
		}
		err = tx.Exec(`UPDATE notifications n SET email_status='skipped'
            WHERE n.recipient_uuid=? AND n.email_status='pending'
              AND NOT EXISTS(SELECT 1 FROM notification_preferences p
                WHERE p.recipient_uuid=n.recipient_uuid AND p.category=n.category AND p.email_enabled)`, user).Error
		if err != nil {
			return err
		}
		prefs.EmailCategories = categories
		out = prefs
		return nil
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}
