package storage

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/facilities/service"
	"fesmu/contract/facilities/service/serviceconnect"
	service "fesmu/contract/fesmu/service/v1"
	"gorm.io/gorm"
)

type roomLookup func(context.Context, []string) (map[string]*pb.Room, error)

func (s *HallStorage) ConfigureRooms(url, token string) {
	if url == "" || token == "" {
		return
	}
	client := serviceconnect.NewRoomServiceClient(&http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, strings.TrimRight(url, "/"))
	s.rooms = func(ctx context.Context, ids []string) (map[string]*pb.Room, error) {
		result := map[string]*pb.Room{}
		off := false
		for chunk := range slices.Chunk(ids, 100) {
			req := connect.NewRequest(&pb.RoomFetchRequest{RoomIds: chunk, Limit: int32(len(chunk)), Archived: &off, SiteArchived: &off})
			req.Header().Set("Authorization", "Bearer "+token)
			res, err := client.RoomFetch(ctx, req)
			if err != nil {
				return nil, err
			}
			for _, r := range res.Msg.Rooms {
				if !r.Archived && r.Room != nil {
					result[r.Room.Id] = r.Room
				}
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
	rooms, err := s.rooms(ctx, ids)
	if err != nil {
		return
	}
	for _, h := range halls {
		if r := rooms[h.RoomID]; r != nil && r.GetProfile().GetBookable() {
			h.Unavailable = false
			h.Capacity = r.GetCapacity()
			h.Equipment = r.Equipment
			h.Name = r.Name
			h.Building = r.Location
		}
	}
}

var errUnavailable = fmt.Errorf("%w: помещение недоступно для бронирования", models.ErrHallBookingInvalid)

func (s *HallStorage) lookup(ctx context.Context, id string) (*pb.Room, error) {
	if s.rooms == nil {
		return nil, errUnavailable
	}
	rooms, err := s.rooms(ctx, []string{id})
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("реестр помещений недоступен"))
	}
	r := rooms[id]
	if !r.GetProfile().GetBookable() {
		return nil, errUnavailable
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
		if err := db.Model(&models.ComputerClassSession{}).Where("lower(trim(room)) = lower(?)", class).Count(&n).Error; err != nil {
			return err
		}
		if n == 0 {
			return fmt.Errorf("%w: класс не найден в расписании", models.ErrHallBookingInvalid)
		}
	}
	if hallID == 0 {
		return db.Create(&models.Hall{Name: r.Name, Building: r.Location, Tone: "sky", RoomID: id, ClassRoom: class}).Error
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

func (s *HallStorage) checkRoom(tx *gorm.DB, h models.Hall, b *models.HallBooking) error {
	if h.RoomID == "" {
		if len(b.Equipment) > 0 {
			return errUnavailable
		}
		return nil
	}
	r, err := s.lookup(tx.Statement.Context, h.RoomID)
	if err != nil {
		return err
	}
	for _, c := range r.Closures {
		if c.DateFrom <= b.Date && b.Date <= c.DateTo {
			return models.ErrHallBookingTaken
		}
	}
	minutes := func(clock string) int32 { t, _ := time.Parse("15:04", clock); return int32(t.Hour()*60 + t.Minute()) }
	if r.OpensAt != nil && (minutes(b.TimeStart) < r.GetOpensAt() || minutes(b.TimeEnd) > r.GetClosesAt()) {
		return errUnavailable
	}
	seen := map[string]bool{}
	for _, name := range b.Equipment {
		if seen[name] || !slices.Contains(r.Equipment, name) {
			return fmt.Errorf("%w: проверьте оснащение помещения", models.ErrHallBookingInvalid)
		}
		seen[name] = true
	}
	if h.ClassRoom != "" {
		var n int64
		if err := tx.Model(&models.ComputerClassSession{}).Where("lower(trim(room))=lower(?) AND date=? AND time_start<? AND time_end>?", h.ClassRoom, b.Date, b.TimeEnd, b.TimeStart).Count(&n).Error; err != nil {
			return err
		}
		if n > 0 {
			return models.ErrHallBookingTaken
		}
	}
	return nil
}

// ClassIntervals exposes times only, never groups, notes or session titles.
func (s *HallStorage) ClassIntervals(ctx context.Context, filter *service.HallBookingFetchRequest) ([]*service.ClassInterval, error) {
	q := s.db.WithContext(ctx).Table("computer_class_sessions AS c").Select("c.id AS session_id, h.id AS hall_id,c.date,c.time_start,c.time_end").Joins("JOIN halls h ON h.class_room <> '' AND lower(trim(h.class_room))=lower(trim(c.room))")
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
