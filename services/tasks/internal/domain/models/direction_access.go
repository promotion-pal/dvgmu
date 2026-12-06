package models

type DirectionAccessRole string

const (
	DirectionAssigner  DirectionAccessRole = "assigner"
	DirectionExecutor  DirectionAccessRole = "executor"
	DirectionRegistrar DirectionAccessRole = "registrar"
)

type DirectionAccess struct {
	DirectionID int64               `gorm:"primaryKey;autoIncrement:false;not null"`
	Role        DirectionAccessRole `gorm:"type:text;primaryKey;not null;check:direction_access_role_check,role IN ('assigner', 'executor', 'registrar')"`
	UserUUID    string              `gorm:"type:uuid;primaryKey;not null"`
	Direction   Direction           `gorm:"foreignKey:DirectionID;constraint:fk_direction_access_direction,OnDelete:CASCADE"`
}

func (DirectionAccess) TableName() string { return "direction_access" }
