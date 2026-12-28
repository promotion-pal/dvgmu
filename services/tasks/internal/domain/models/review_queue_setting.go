package models

type ReviewQueueSetting struct {
	ID        int16  `gorm:"primaryKey;autoIncrement:false;check:review_queue_settings_singleton,id = 1"`
	QueueCode string `gorm:"type:varchar(64);not null"`
	Queue     Queue  `gorm:"foreignKey:QueueCode;references:Code;constraint:fk_review_queue_settings_queue,OnDelete:RESTRICT"`
}
