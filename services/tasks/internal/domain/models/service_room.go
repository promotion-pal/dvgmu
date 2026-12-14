package models

type ServiceRoom struct {
	ServiceID int64   `gorm:"primaryKey;autoIncrement:false"`
	RoomID    string  `gorm:"type:varchar(128);primaryKey"`
	RoomName  string  `gorm:"type:text;not null"`
	Service   Service `gorm:"foreignKey:ServiceID;constraint:OnDelete:CASCADE"`
}
