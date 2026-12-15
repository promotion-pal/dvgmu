package models

import "time"

type ContentEntry struct {
	ID          int64      `gorm:"primaryKey;autoIncrement"`
	Collection  string     `gorm:"size:80;not null;uniqueIndex:idx_content_collection_slug"`
	Slug        string     `gorm:"size:180;not null;uniqueIndex:idx_content_collection_slug"`
	Title       string     `gorm:"size:300;not null"`
	DataJSON    string     `gorm:"column:data_json;type:jsonb;not null;default:'{}'"`
	Status      string     `gorm:"size:20;not null;default:'draft';index"`
	SortOrder   int        `gorm:"not null;default:0"`
	CreatedAt   time.Time  `gorm:"not null"`
	UpdatedAt   time.Time  `gorm:"not null"`
	PublishedAt *time.Time `gorm:"index"`
}

func (ContentEntry) TableName() string { return "clinic_content" }
