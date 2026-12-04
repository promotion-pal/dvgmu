package storage

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
)

type roomDirectory struct {
	client api.RoomServiceClient
	token  string
}

func (s *Storage) ConnectRooms(client *http.Client, url, token string) {
	s.directory = &roomDirectory{api.NewRoomServiceClient(client, url), token}
}

func signed[T any](msg *T, token string) *connect.Request[T] {
	req := connect.NewRequest(msg)
	req.Header().Set("Authorization", "Bearer "+token)
	return req
}

func (s *Storage) RefreshRooms(ctx context.Context) error {
	if s.directory == nil {
		return nil
	}
	return s.Write(ctx, func(tx *Storage) error { return tx.syncRooms(ctx) })
}

func (s *Storage) ConfirmFacilities(ctx context.Context, expected []models.Room, sites []models.Site) error {
	if s.directory == nil {
		return nil
	}
	if err := s.RefreshRooms(ctx); err != nil {
		return err
	}
	if len(sites) > 0 {
		wanted := make(map[string]models.Site, len(sites))
		for _, site := range sites {
			wanted[site.ID] = site
		}
		var current []models.Site
		if err := s.db.WithContext(ctx).Where("id IN ?", slices.Collect(maps.Keys(wanted))).Find(&current).Error; err != nil {
			return err
		}
		for _, site := range current {
			want := wanted[site.ID]
			if site.Name == want.Name && site.Address == want.Address && site.MeetingPoint == want.MeetingPoint && site.Clinical == want.Clinical {
				delete(wanted, site.ID)
			}
		}
		if len(wanted) != 0 {
			return connect.NewError(connect.CodeAborted, errors.New("корпус уже изменился, обновите справочник"))
		}
	}
	if len(expected) == 0 {
		return nil
	}
	ids := make([]string, 0, len(expected))
	for _, room := range expected {
		ids = append(ids, room.ID)
	}
	var rows []models.Room
	if err := s.db.WithContext(ctx).Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return err
	}
	byID := make(map[string]models.Room, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	for _, r := range expected {
		current := byID[r.ID]
		if current.Name != r.Name || current.SiteID != r.SiteID || current.Capacity != r.Capacity ||
			current.OpensAt != r.OpensAt || current.ClosesAt != r.ClosesAt || !slices.Equal(current.Equipment, r.Equipment) {
			return connect.NewError(connect.CodeAborted, errors.New("карточка помещения изменилась в реестре"))
		}
	}
	return nil
}

func (s *Storage) WriteWithRooms(ctx context.Context, fn func(*Storage) error) error {
	return s.Write(ctx, func(tx *Storage) error {
		if err := tx.syncRooms(ctx); err != nil {
			return err
		}
		return fn(tx)
	})
}

func (s *Storage) syncRooms(ctx context.Context) error {
	if s.directory == nil {
		return nil
	}
	db := s.db.WithContext(ctx)
	var pending []models.Room
	if err := db.Joins("Site").Where("rooms.directory_pending AND rooms.id <> ?", models.RemoteRoomID).Find(&pending).Error; err != nil {
		return err
	}
	for _, r := range pending {
		if err := s.exportRoom(ctx, r); err != nil {
			return err
		}
	}
	var state struct {
		Revision            int64
		LegacyImported      bool
		SiteCatalogRevision int64
	}
	if err := db.Raw("SELECT revision, legacy_imported, site_catalog_revision FROM room_directory_cursor WHERE singleton").Scan(&state).Error; err != nil {
		return err
	}
	if !state.LegacyImported {
		if err := s.importFacilities(ctx); err != nil {
			return err
		}
	}
	if err := s.syncSites(ctx, state.SiteCatalogRevision); err != nil {
		return err
	}
	cursor := state.Revision
	const limit = 100
	for {
		res, err := s.directory.client.RoomChangesFetch(ctx, signed(&pb.RoomChangesFetchRequest{AfterRevision: cursor, Limit: limit}, s.directory.token))
		if err != nil {
			return directoryError(err)
		}
		for _, record := range res.Msg.Changes {
			if err := s.projectRoom(ctx, record); err != nil {
				return err
			}
			cursor = record.Revision
		}
		if len(res.Msg.Changes) > 0 {
			if err := db.Exec("UPDATE room_directory_cursor SET revision = ? WHERE singleton", cursor).Error; err != nil {
				return err
			}
		}
		if len(res.Msg.Changes) < limit {
			return nil
		}
	}
}

func directoryError(err error) error {
	if connect.CodeOf(err) == connect.CodeAborted {
		return err
	}
	return connect.NewError(connect.CodeUnavailable, errors.New("реестр помещений недоступен"))
}

func (s *Storage) exportRoom(ctx context.Context, r models.Room) error {
	d := s.directory
	latest, err := d.client.RoomByID(ctx, signed(&pb.RoomByIDRequest{Id: r.ID}, d.token))
	var room *pb.Room
	if connect.CodeOf(err) == connect.CodeNotFound {
		room = &pb.Room{Id: r.ID, Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Location: r.Site.Address}
	} else if err != nil {
		return directoryError(err)
	} else if latest.Msg.Revision != r.DirectoryRevision {
		return s.projectRoom(ctx, latest.Msg)
	} else {
		room = latest.Msg.Room
	}
	room.Name, room.Capacity, room.SiteId = r.Name, &r.Capacity, r.SiteID
	room.OpensAt, room.ClosesAt, room.Equipment = &r.OpensAt, &r.ClosesAt, r.Equipment
	saved, err := d.client.RoomSave(ctx, signed(&pb.RoomSaveRequest{Room: room, ExpectedRevision: r.DirectoryRevision}, d.token))
	if err != nil {
		return directoryError(err)
	}
	return s.projectRoom(ctx, saved.Msg)
}

func (s *Storage) projectRoom(ctx context.Context, record *pb.RoomRecord) error {
	r := record.Room
	closures, err := json.Marshal(r.Closures)
	if err != nil {
		return err
	}
	equipment, err := json.Marshal(r.Equipment)
	if err != nil {
		return err
	}
	end := int32(1440)
	if r.ClosesAt != nil {
		end = *r.ClosesAt
	}
	db := s.db.WithContext(ctx)
	result := db.Exec(`INSERT INTO rooms (id,name,directory_site_id,site_id,capacity,equipment,opens_at,closes_at,directory_revision,directory_pending,retired,closures,location)
 VALUES (?, ?, ?, (SELECT id FROM sites WHERE id = ?), ?, ?::jsonb, ?, ?, ?, false, ?, ?::jsonb, ?)
 ON CONFLICT (id) DO UPDATE SET name=excluded.name,directory_site_id=excluded.directory_site_id,site_id=excluded.site_id,capacity=excluded.capacity,
 equipment=excluded.equipment,opens_at=excluded.opens_at,closes_at=excluded.closes_at,directory_revision=excluded.directory_revision,
 directory_pending=false,retired=excluded.retired,closures=excluded.closures,location=excluded.location
 WHERE rooms.directory_revision <= excluded.directory_revision`,
		r.Id, r.Name, r.SiteId, r.SiteId, r.GetCapacity(), string(equipment), r.GetOpensAt(), end, record.Revision,
		record.Archived || r.Purpose != pb.RoomPurpose_ROOM_PURPOSE_TEACHING, string(closures), r.Location)
	if result.Error != nil || result.RowsAffected == 0 || r.Departments == nil {
		return result.Error
	}
	if err := db.Where("room_id = ?", r.Id).Delete(&DepartmentRoom{}).Error; err != nil {
		return err
	}
	if len(r.Departments.Ids) == 0 {
		return nil
	}
	links := make([]DepartmentRoom, 0, len(r.Departments.Ids))
	for _, dep := range r.Departments.Ids {
		links = append(links, DepartmentRoom{DepartmentID: dep, RoomID: r.Id})
	}
	return db.Create(&links).Error
}
