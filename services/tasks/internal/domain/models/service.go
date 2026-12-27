package models

type ServiceRoomMode string

const (
	ServiceRoomNone     ServiceRoomMode = "none"
	ServiceRoomAny      ServiceRoomMode = "any"
	ServiceRoomSelected ServiceRoomMode = "selected"
)

type Service struct {
	CertificateJournal   bool  `gorm:"not null;default:false"`
	Paper                bool  `gorm:"not null;default:false"`
	Electronic           bool  `gorm:"not null;default:false"`
	PublishedVersionID   int64 `gorm:"->;-:migration"`
	PDFAvailable         bool  `gorm:"->;-:migration"`
	DescriptionRequired  bool
	Confidential         bool
	RequiredRoute        bool
	ApplicantRole        string          `gorm:"not null;default:all"`
	AutoPriorityRules    string          `gorm:"type:jsonb;not null;default:'{}'"`
	RoomMode             ServiceRoomMode `gorm:"type:text;not null;default:none;check:services_room_mode_check,room_mode IN ('none','any','selected')"`
	ID                   int64           `gorm:"primaryKey;autoIncrement;index:services_direction_id_idx,priority:2"`
	DirectionID          int64           `gorm:"not null;uniqueIndex:services_direction_code_key,priority:1;index:services_direction_id_idx,priority:1"`
	Direction            Direction       `gorm:"constraint:fk_services_direction,OnDelete:RESTRICT"`
	Code                 string          `gorm:"type:varchar(64);not null;uniqueIndex:services_direction_code_key,priority:2"`
	Name                 string          `gorm:"type:varchar(150);not null"`
	Description          string          `gorm:"type:text;not null"`
	SortOrder            int32           `gorm:"not null;default:0"`
	SLACompletionMinutes int32           `gorm:"not null;default:0;check:services_sla_completion_minutes_check,sla_completion_minutes >= 0"`
	Active               bool            `gorm:"not null;default:true"`
}
