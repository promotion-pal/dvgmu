package models

type ServiceStartTransition struct {
	ServiceID    int64   `gorm:"primaryKey;autoIncrement:false"`
	FromStatusID int64   `gorm:"not null;check:service_start_transitions_distinct_statuses,from_status_id <> to_status_id"`
	ToStatusID   int64   `gorm:"not null"`
	Service      Service `gorm:"constraint:fk_service_start_transitions_service,OnDelete:CASCADE"`
	FromStatus   Status  `gorm:"constraint:fk_service_start_transitions_from_status,OnDelete:RESTRICT"`
	ToStatus     Status  `gorm:"constraint:fk_service_start_transitions_to_status,OnDelete:RESTRICT"`
}
