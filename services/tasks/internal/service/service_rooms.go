package service

import (
	"context"
	"errors"
	"strings"

	"dvgmu/tasks/internal/domain/models"
	pb "fesmu/contract/facilities/service"
)

var (
	ErrInvalidRoomMode       = errors.New("выберите режим помещения и укажите помещения для режима «Только выбранные»")
	ErrInvalidRoomSelection  = errors.New("укажите до 100 уникальных помещений")
	ErrInactiveRoomSelection = errors.New("одно или несколько помещений недоступны для выбора")
	ErrFacilitiesUnavailable = errors.New("справочник помещений недоступен")
)

type RoomDirectory interface {
	ListRooms(context.Context, string, int32) (*pb.RoomFetchResponse, error)
	FindActiveRooms(context.Context, []string) ([]*pb.RoomRecord, error)
}

func (s *ServiceSettingsService) ListAvailableRooms(ctx context.Context, after string) (*pb.RoomFetchResponse, error) {
	if s.rooms == nil {
		return nil, ErrFacilitiesUnavailable
	}
	page, err := s.rooms.ListRooms(ctx, after, 100)
	if err != nil {
		return nil, errors.Join(ErrFacilitiesUnavailable, err)
	}
	return page, nil
}

func (s *ServiceSettingsService) GetRooms(ctx context.Context, serviceID int64) (models.ServiceRoomMode, []models.ServiceRoom, error) {
	if serviceID <= 0 {
		return "", nil, ErrInvalidServiceSettings
	}
	return s.storage.GetRooms(ctx, serviceID)
}

func (s *ServiceSettingsService) UpdateRooms(ctx context.Context, serviceID int64, mode models.ServiceRoomMode, ids []string) ([]models.ServiceRoom, error) {
	if serviceID <= 0 {
		return nil, ErrInvalidServiceSettings
	}
	switch mode {
	case models.ServiceRoomNone, models.ServiceRoomAny:
		if len(ids) != 0 {
			return nil, ErrInvalidRoomMode
		}
	case models.ServiceRoomSelected:
		if len(ids) == 0 {
			return nil, ErrInvalidRoomMode
		}
	default:
		return nil, ErrInvalidRoomMode
	}
	if len(ids) > 100 {
		return nil, ErrInvalidRoomSelection
	}
	selected := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		if id == "" || !validRoomID(id) {
			return nil, ErrInvalidRoomSelection
		}
		if _, exists := selected[id]; exists {
			return nil, ErrInvalidRoomSelection
		}
		selected[id] = struct{}{}
	}
	var rooms []models.ServiceRoom
	if len(ids) > 0 {
		if s.rooms == nil {
			return nil, ErrFacilitiesUnavailable
		}
		records, err := s.rooms.FindActiveRooms(ctx, ids)
		if err != nil {
			return nil, errors.Join(ErrFacilitiesUnavailable, err)
		}
		for _, record := range records {
			room := record.GetRoom()
			if _, requested := selected[room.GetId()]; requested && !record.GetArchived() {
				rooms = append(rooms, models.ServiceRoom{ServiceID: serviceID, RoomID: room.GetId(), RoomName: room.GetName()})
				delete(selected, room.GetId())
			}
		}
		if len(selected) != 0 {
			return nil, ErrInactiveRoomSelection
		}
	}
	return rooms, s.storage.ReplaceRooms(ctx, serviceID, mode, rooms)
}

func validRoomID(id string) bool {
	return len(id) <= 128 && id == strings.TrimSpace(id) && !strings.ContainsRune(id, 0)
}

func findActiveRoom(ctx context.Context, directory RoomDirectory, id string) (*pb.Room, error) {
	if directory == nil {
		return nil, ErrFacilitiesUnavailable
	}
	rooms, err := directory.FindActiveRooms(ctx, []string{id})
	if err != nil {
		return nil, errors.Join(ErrFacilitiesUnavailable, err)
	}
	if len(rooms) != 1 || rooms[0].GetRoom().GetId() != id || rooms[0].GetArchived() {
		return nil, ErrCatalogRoomUnavailable
	}
	return rooms[0].GetRoom(), nil
}
