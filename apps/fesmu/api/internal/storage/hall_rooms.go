package storage

import (
	"context"
	"fmt"
	"slices"

	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/facilities/service"
	service "fesmu/contract/fesmu/service/v1"
	"gorm.io/gorm"
)

type hallRoom struct {
	*pb.Room
	building string
}

type roomLookup func(ctx context.Context, ids []string, display bool) (map[string]hallRoom, error)

func (s *HallStorage) ConfigureRooms(url, token string) {
	if url == "" || token == "" {
		return
	}
	directory := newRoomDirectory(url, token)
	s.rooms = func(ctx context.Context, ids []string, display bool) (map[string]hallRoom, error) {
		result := map[string]hallRoom{}
		var siteIDs []string
		for chunk := range slices.Chunk(ids, 100) {
			page, err := directory.roomPage(ctx, "", chunk...)
			if err != nil {
				return nil, err
			}
			for _, r := range page.Rooms {
				if r.Archived || r.Room == nil {
					continue
				}
				result[r.Room.Id] = hallRoom{r.Room, r.Room.Location}
				if r.Room.SiteId != "" && !slices.Contains(siteIDs, r.Room.SiteId) {
					siteIDs = append(siteIDs, r.Room.SiteId)
				}
			}
		}
		if len(siteIDs) != 0 {
			if display {
				// Even a single linked room can belong to one of several namesake sites.
				siteIDs = nil
			}
			sites, err := directory.activeSites(ctx, siteIDs...)
			if err != nil {
				return nil, err
			}
			counts := make(map[string]int)
			if display {
				for _, site := range sites {
					counts[site.Name]++
				}
			}
			for id, room := range result {
				if room.SiteId == "" {
					continue
				}
				site := sites[room.SiteId]
				if site == nil {
					delete(result, id)
					continue
				}
				room.building = site.Name
				if counts[site.Name] > 1 && site.Address != "" {
					room.building += " · " + site.Address
				}
				result[id] = room
			}
		}
		return result, nil
	}
}

func (s *HallStorage) enrich(ctx context.Context, halls []*models.Hall) {
	var ids []string
	for _, h := range halls {
		if h.RoomID != "" {
			ids = append(ids, h.RoomID)
			h.Unavailable = true
		}
	}
	if len(ids) == 0 || s.rooms == nil {
		return
	}
	rooms, err := s.rooms(ctx, ids, true)
	if err != nil {
		return
	}
	for _, h := range halls {
		if r, ok := rooms[h.RoomID]; ok && r.GetProfile().GetBookable() {
			h.Unavailable = false
			h.Capacity = r.GetCapacity()
			h.RoomNumber = r.RoomNumber
			h.Floor = r.Floor
			h.Equipment = r.Equipment
			h.Name = r.Name
			h.Building = r.building
		}
	}
}

var errUnavailable = fmt.Errorf("%w: помещение недоступно для бронирования", models.ErrHallBookingInvalid)

func (s *HallStorage) lookup(ctx context.Context, id string) (hallRoom, error) {
	if s.rooms == nil {
		return hallRoom{}, errUnavailable
	}
	rooms, err := s.rooms(ctx, []string{id}, false)
	if err != nil {
		return hallRoom{}, err
	}
	r := rooms[id]
	if !r.GetProfile().GetBookable() {
		return hallRoom{}, errUnavailable
	}
	return r, nil
}

// Bind once: silently moving an existing calendar would move its reservations.
func (s *HallStorage) LinkRoom(ctx context.Context, hallID int64, id, class string) error {
	r, err := s.lookup(ctx, id)
	if err != nil {
		return err
	}
	db := s.db.WithContext(ctx)
	if class != "" {
		var n int64
		if err := db.Model(&models.ComputerClassSession{}).Where("hall_class_key(room) = hall_class_key(?)", class).Count(&n).Error; err != nil {
			return err
		}
		if n == 0 {
			return fmt.Errorf("%w: класс не найден в расписании", models.ErrHallBookingInvalid)
		}
	}
	if hallID == 0 {
		return db.Create(&models.Hall{Name: r.Name, Building: r.building, Tone: "sky", RoomID: id, ClassRoom: class}).Error
	}
	res := db.Model(&models.Hall{}).Where("id=? AND COALESCE(room_id,'')=''", hallID).Updates(map[string]any{"room_id": id, "class_room": class})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return models.ErrHallBookingDecided
	}
	return nil
}

// ClassIntervals exposes times only, never groups, notes or session titles.
func (s *HallStorage) ClassIntervals(ctx context.Context, filter *service.HallBookingFetchRequest) ([]*service.ClassInterval, error) {
	local, err := classIntervals(s.db.WithContext(ctx), filter)
	if err != nil || s.schedule == nil {
		return local, err
	}
	var halls []models.Hall
	q := s.db.WithContext(ctx).Select("id,room_id").Where("room_id<>''")
	if filter.HallId != 0 {
		q = q.Where("id=?", filter.HallId)
	}
	if err = q.Find(&halls).Error; err != nil {
		return nil, err
	}
	ids := map[string]int64{}
	for _, h := range halls {
		ids[h.RoomID] = h.ID
	}
	extra, err := s.published(ctx, ids, filter, false)
	return append(local, extra...), err
}
func classIntervals(db *gorm.DB, filter *service.HallBookingFetchRequest) ([]*service.ClassInterval, error) {
	q := db.Table("computer_class_sessions AS c").Select("c.id AS session_id, h.id AS hall_id,c.date,c.time_start,c.time_end").Joins("JOIN halls h ON h.class_room <> '' AND hall_class_key(h.class_room)=hall_class_key(c.room)")
	if filter.HallId != 0 {
		q = q.Where("h.id=?", filter.HallId)
	}
	if filter.DateFrom != "" {
		q = q.Where("c.date>=?", filter.DateFrom)
	}
	if filter.DateTo != "" {
		q = q.Where("c.date<=?", filter.DateTo)
	}
	var rows []*service.ClassInterval
	err := q.Order("c.date,c.time_start,c.id").Scan(&rows).Error
	return rows, err
}
