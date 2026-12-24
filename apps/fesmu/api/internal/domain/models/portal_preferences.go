package models

// A nil list has no saved preference. An empty list clears favorites or restores role shortcuts.
type PortalPreference struct {
	UserUUID     string   `gorm:"type:uuid;primaryKey"`
	Role         int32    `gorm:"type:integer;primaryKey;autoIncrement:false"`
	Favorites    []string `gorm:"type:jsonb;serializer:json"`
	QuickActions []string `gorm:"type:jsonb;serializer:json"`
}
