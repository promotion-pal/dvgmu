package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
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
	refresh, err := s.fetchRoomRefresh(ctx)
	if err != nil {
		return err
	}
	if !refresh.legacy && !refresh.sites.changed && len(refresh.rooms) == 0 {
		return nil
	}
	return s.Write(ctx, func(tx *Storage) error { return tx.applyRoomRefresh(ctx, refresh) })
}

func (s *Storage) ReadWithRooms(ctx context.Context, fn func(*Storage) error) error {
	if err := s.RefreshRooms(ctx); err != nil {
		return err
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(&Storage{db: tx, directory: s.directory, portal: s.portal})
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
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
		if current.Retired && current.DirectoryRevision == 0 {
			return archivedSiteError()
		}
		if current.Name != r.Name || current.SiteID != r.SiteID || current.Capacity != r.Capacity ||
			current.OpensAt != r.OpensAt || current.ClosesAt != r.ClosesAt || !slices.Equal(current.Equipment, r.Equipment) {
			return connect.NewError(connect.CodeAborted, errors.New("карточка помещения изменилась в реестре"))
		}
	}
	return nil
}

func (s *Storage) WriteWithRooms(ctx context.Context, fn func(*Storage) error) error {
	if s.directory == nil {
		return s.Write(ctx, fn)
	}
	refresh, err := s.fetchRoomRefresh(ctx)
	if err != nil {
		return err
	}
	return s.Write(ctx, func(tx *Storage) error {
		if err := tx.applyRoomRefresh(ctx, refresh); err != nil {
			return err
		}
		return fn(tx)
	})
}

type roomDirectoryState struct {
	Revision            int64
	LegacyImported      bool
	SiteCatalogRevision int64
	Pending             bool
}

func (s *Storage) roomDirectoryState(ctx context.Context) (roomDirectoryState, error) {
	var state roomDirectoryState
	err := s.db.WithContext(ctx).Raw(`SELECT revision, legacy_imported, site_catalog_revision,
		EXISTS (SELECT 1 FROM rooms WHERE directory_pending AND id <> ?) OR
		EXISTS (SELECT 1 FROM sites WHERE directory_pending AND id <> ?) AS pending
		FROM room_directory_cursor WHERE singleton`, models.RemoteRoomID, models.RemoteRoomID).Scan(&state).Error
	return state, err
}

type roomRefresh struct {
	legacy bool
	sites  siteRefresh
	rooms  []*pb.RoomRecord
}

func (s *Storage) fetchRoomRefresh(ctx context.Context) (roomRefresh, error) {
	var refresh roomRefresh
	state, err := s.roomDirectoryState(ctx)
	if err != nil {
		return refresh, err
	}
	refresh.legacy = !state.LegacyImported || state.Pending
	if refresh.legacy {
		return refresh, nil
	}
	refresh.sites, err = s.fetchSites(ctx, state.SiteCatalogRevision)
	if err != nil {
		return refresh, err
	}
	_, err = s.scanRoomChanges(ctx, state.Revision, func(record *pb.RoomRecord) error {
		refresh.rooms = append(refresh.rooms, record)
		return nil
	})
	return refresh, err
}

func (s *Storage) applyRoomRefresh(ctx context.Context, refresh roomRefresh) error {
	state, err := s.roomDirectoryState(ctx)
	if err != nil {
		return err
	}
	if !state.LegacyImported || state.Pending {
		return s.syncLegacyRooms(ctx, state)
	}
	if refresh.sites.changed && (refresh.sites.revision > state.SiteCatalogRevision || refresh.sites.revision == 0 && state.SiteCatalogRevision == 0) {
		if err := s.applySites(ctx, refresh.sites, state.SiteCatalogRevision); err != nil {
			return err
		}
	}
	cursor := state.Revision
	for _, record := range refresh.rooms {
		if record.Revision > cursor {
			if err := s.projectRoom(ctx, record); err != nil {
				return err
			}
			cursor = record.Revision
		}
	}
	return s.advanceRoomCursor(ctx, state.Revision, cursor)
}

func (s *Storage) syncLegacyRooms(ctx context.Context, state roomDirectoryState) error {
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
	if !state.LegacyImported {
		if err := s.importFacilities(ctx); err != nil {
			return err
		}
	}
	if err := s.syncSites(ctx, state.SiteCatalogRevision); err != nil {
		return err
	}
	cursor, err := s.scanRoomChanges(ctx, state.Revision, func(record *pb.RoomRecord) error {
		return s.projectRoom(ctx, record)
	})
	if err != nil {
		return err
	}
	return s.advanceRoomCursor(ctx, state.Revision, cursor)
}

func (s *Storage) scanRoomChanges(ctx context.Context, cursor int64, visit func(*pb.RoomRecord) error) (int64, error) {
	const limit = 100
	for {
		res, err := s.directory.client.RoomChangesFetch(ctx, signed(&pb.RoomChangesFetchRequest{AfterRevision: cursor, Limit: limit}, s.directory.token))
		if err != nil {
			return cursor, directoryError(err)
		}
		for _, record := range res.Msg.Changes {
			if err := visit(record); err != nil {
				return cursor, err
			}
			cursor = record.Revision
		}
		if len(res.Msg.Changes) < limit {
			return cursor, nil
		}
	}
}

func (s *Storage) advanceRoomCursor(ctx context.Context, previous, cursor int64) error {
	if cursor == previous {
		return nil
	}
	return s.db.WithContext(ctx).Exec("UPDATE room_directory_cursor SET revision = ? WHERE singleton", cursor).Error
}

func directoryError(err error) error {
	if connect.CodeOf(err) == connect.CodeAborted {
		return err
	}
	return connect.NewError(connect.CodeUnavailable, errors.New("реестр помещений недоступен"))
}

func archivedSiteError() error {
	return connect.NewError(connect.CodeFailedPrecondition, errors.New("корпус или клиническая база находится в архиве"))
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
		return s.projectExportedRoom(ctx, r, latest.Msg)
	} else {
		room = proto.CloneOf(latest.Msg.Room)
	}
	room.Name, room.Capacity, room.SiteId = r.Name, &r.Capacity, r.SiteID
	room.OpensAt, room.ClosesAt, room.Equipment = &r.OpensAt, &r.ClosesAt, r.Equipment
	saved, err := d.client.RoomSave(ctx, signed(&pb.RoomSaveRequest{Room: room, ExpectedRevision: r.DirectoryRevision}, d.token))
	if connect.CodeOf(err) == connect.CodeFailedPrecondition {
		if latest != nil {
			return s.projectRoom(ctx, latest.Msg)
		}
		return s.db.WithContext(ctx).Table("rooms").Where("id = ?", r.ID).
			Updates(map[string]any{"directory_pending": false, "retired": true}).Error
	}
	if err != nil {
		return directoryError(err)
	}
	return s.projectExportedRoom(ctx, r, saved.Msg)
}

func (s *Storage) projectExportedRoom(ctx context.Context, room models.Room, record *pb.RoomRecord) error {
	if room.Retired && room.DirectoryRevision == 0 && record.Room.GetDepartments() == nil {
		if err := s.importRoomDepartments(ctx, s.db.WithContext(ctx).Where("room_id = ?", room.ID)); err != nil {
			return err
		}
	}
	return s.projectRoom(ctx, record)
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
	result := db.Exec(`INSERT INTO rooms (id,name,room_number,directory_site_id,site_id,capacity,equipment,opens_at,closes_at,directory_revision,directory_pending,retired,closures,location)
 VALUES (?, ?, ?, ?, (SELECT id FROM sites WHERE id = ?), ?, ?::jsonb, ?, ?, ?, false, ?, ?::jsonb, ?)
 ON CONFLICT (id) DO UPDATE SET name=excluded.name,room_number=excluded.room_number,directory_site_id=excluded.directory_site_id,site_id=excluded.site_id,capacity=excluded.capacity,
 equipment=excluded.equipment,opens_at=excluded.opens_at,closes_at=excluded.closes_at,directory_revision=excluded.directory_revision,
 directory_pending=false,retired=excluded.retired,closures=excluded.closures,location=excluded.location
 WHERE rooms.directory_revision <= excluded.directory_revision`,
		r.Id, r.Name, r.RoomNumber, r.SiteId, r.SiteId, r.GetCapacity(), string(equipment), r.GetOpensAt(), end, record.Revision,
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

func (s *Storage) CheckRoomProjection(ctx context.Context) error {
	if s.directory == nil {
		return errors.New("не задан реестр помещений Facilities")
	}
	state, err := s.roomDirectoryState(ctx)
	if err != nil {
		return err
	}
	if !state.LegacyImported || state.Pending {
		return errors.New("завершите синхронизацию справочника помещений до импорта расписания")
	}
	sites, err := s.directory.client.SiteFetch(ctx, signed(&pb.SiteFetchRequest{KnownCatalogRevision: state.SiteCatalogRevision, Limit: 1}, s.directory.token))
	if err != nil {
		return directoryError(err)
	}
	rooms, err := s.directory.client.RoomChangesFetch(ctx, signed(&pb.RoomChangesFetchRequest{AfterRevision: state.Revision, Limit: 1}, s.directory.token))
	if err != nil {
		return directoryError(err)
	}
	if state.SiteCatalogRevision == 0 || state.SiteCatalogRevision != sites.Msg.CatalogRevision || len(rooms.Msg.Changes) != 0 {
		return errors.New("справочник помещений изменился, синхронизируйте Schedula с Facilities и повторите проверку")
	}
	return nil
}
