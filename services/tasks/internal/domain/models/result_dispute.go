package models

type ServiceResultDisputeSettings struct {
	ServiceID             int64   `gorm:"primaryKey;autoIncrement:false"`
	ReturnStatusID        int64   `gorm:"not null"`
	DisputeTimeoutMinutes int32   `gorm:"not null;check:dispute_timeout_minutes > 0"`
	Service               Service `gorm:"constraint:OnDelete:CASCADE"`
	ReturnStatus          Status
}
