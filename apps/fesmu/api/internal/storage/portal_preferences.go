package storage

import (
	"context"

	"dvgmu/api/internal/domain/models"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type PortalPreferences struct{ db *gorm.DB }

func NewPortalPreferences(db *gorm.DB) *PortalPreferences { return &PortalPreferences{db: db} }

// Merge each list independently so that saving shortcuts cannot overwrite favorites
// from another device. An older browser can only initialize an unset column.
func (s *PortalPreferences) Sync(ctx context.Context, change models.PortalPreference, initialize bool) (models.PortalPreference, error) {
	db := s.db.WithContext(ctx)
	updates := map[string]any{}
	for column, urls := range map[string][]string{"favorites": change.Favorites, "quick_actions": change.QuickActions} {
		if urls == nil {
			continue
		}
		if initialize {
			updates[column] = gorm.Expr("COALESCE(portal_preferences." + column + ", excluded." + column + ")")
		} else {
			updates[column] = clause.Column{Table: "excluded", Name: column}
		}
	}
	if len(updates) > 0 {
		conflict := clause.OnConflict{Columns: []clause.Column{{Name: "user_uuid"}, {Name: "role"}}, DoUpdates: clause.Assignments(updates)}
		if err := db.Clauses(conflict).Create(&change).Error; err != nil {
			return models.PortalPreference{}, err
		}
	}
	var saved models.PortalPreference
	err := db.Where("user_uuid = ? AND role = ?", change.UserUUID, change.Role).Limit(1).Find(&saved).Error
	return saved, err
}
