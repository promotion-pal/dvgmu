package models

import (
	"fmt"
	"strings"
	"time"

	"dvgmu/mdm/internal/utils"
	entity "fesmu/contract/mdm/entity"
	enum "fesmu/contract/mdm/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Dormitory struct {
	ID        int64                      `gorm:"primaryKey;autoIncrement"`
	UserID    int64                      `gorm:"not null;uniqueIndex"`
	Building  enum.UserDormitoryBuilding `gorm:"not null"`
	Room      string                     `gorm:"size:64;not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (Dormitory) TableName() string { return "dormitory_profiles" }

func (d *Dormitory) ToProto() *entity.Dormitory {
	return &entity.Dormitory{Id: d.ID, UserId: d.UserID, Building: d.Building, Room: d.Room, CreatedAt: timestamppb.New(d.CreatedAt), UpdatedAt: timestamppb.New(d.UpdatedAt)}
}

func NewDormitory(userID int64, building enum.UserDormitoryBuilding, room string) (*Dormitory, error) {
	room = strings.TrimSpace(room)
	if userID <= 0 {
		return nil, fmt.Errorf("%w: user_id is required", utils.ErrInvalidUser)
	}
	if building != enum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_2 && building != enum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_3 && building != enum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_4 {
		return nil, fmt.Errorf("%w: dormitory building must be 2, 3, or 4", utils.ErrInvalidUser)
	}
	if room == "" || len(room) > 64 {
		return nil, fmt.Errorf("%w: dormitory room is required and must be at most 64 characters", utils.ErrInvalidUser)
	}
	now := time.Now().UTC()
	return &Dormitory{UserID: userID, Building: building, Room: room, CreatedAt: now, UpdatedAt: now}, nil
}
