package models

type QueuePermission string

const (
	QueueViewPermission   QueuePermission = "queue_view_access"
	QueueAssignPermission QueuePermission = "queue_assign_access"
)

type QueueViewAccess struct {
	QueueCode string `gorm:"type:varchar(64);primaryKey;index:queue_view_access_user_queue_idx,priority:2"`
	UserUUID  string `gorm:"type:uuid;primaryKey;index:queue_view_access_user_queue_idx,priority:1"`
	Queue     Queue  `gorm:"foreignKey:QueueCode;references:Code;constraint:fk_queue_view_access_queue,OnDelete:RESTRICT"`
}

func (QueueViewAccess) TableName() string { return string(QueueViewPermission) }

type QueueAssignAccess struct {
	QueueCode string `gorm:"type:varchar(64);primaryKey"`
	UserUUID  string `gorm:"type:uuid;primaryKey"`
	Queue     Queue  `gorm:"foreignKey:QueueCode;references:Code;constraint:fk_queue_assign_access_queue,OnDelete:RESTRICT"`
}

func (QueueAssignAccess) TableName() string { return string(QueueAssignPermission) }
