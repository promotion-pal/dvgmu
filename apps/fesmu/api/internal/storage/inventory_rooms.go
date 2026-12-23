package storage

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	service "fesmu/contract/fesmu/service/v1"
)

type InventoryRooms struct {
	*roomDirectory
}

func NewInventoryRooms(url, token string) *InventoryRooms {
	return &InventoryRooms{newRoomDirectory(url, token)}
}

func (s *InventoryRooms) ValidateRoom(ctx context.Context, id string) error {
	if id == "" || strings.TrimSpace(id) != id || len(id) > 128 {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("некорректный ID помещения"))
	}
	page, err := s.roomPage(ctx, "", id)
	if err != nil {
		return err
	}
	for _, record := range page.Rooms {
		if record.Archived || record.Room.GetId() != id {
			continue
		}
		if record.Room.SiteId == "" {
			return nil
		}
		sites, err := s.activeSites(ctx, record.Room.SiteId)
		if err != nil {
			return err
		}
		if _, ok := sites[record.Room.SiteId]; ok {
			return nil
		}
	}
	return connect.NewError(connect.CodeInvalidArgument, errors.New("помещение не найдено или в архиве"))
}

func (s *InventoryRooms) InventoryRoomFetch(ctx context.Context) ([]*service.InventoryRoom, error) {
	sites, err := s.activeSites(ctx)
	if err != nil {
		return nil, err
	}
	counts := make(map[string]int)
	for _, site := range sites {
		counts[site.Name]++
	}
	var result []*service.InventoryRoom
	for after := ""; ; {
		page, err := s.roomPage(ctx, after)
		if err != nil {
			return nil, err
		}
		for _, record := range page.Rooms {
			room := record.Room
			if record.Archived || room.GetId() == "" {
				continue
			}
			label := room.Location
			if room.SiteId != "" {
				site := sites[room.SiteId]
				if site == nil {
					continue
				}
				label = site.Name
				if counts[site.Name] > 1 && site.Address != "" {
					label += " · " + site.Address
				}
			}
			result = append(result, &service.InventoryRoom{
				Id: room.Id, Name: room.Name, SiteId: room.SiteId, SiteName: label,
				Floor: room.Floor, RoomNumber: room.RoomNumber,
			})
		}
		after = page.NextAfterId
		if after == "" {
			return result, nil
		}
	}
}
