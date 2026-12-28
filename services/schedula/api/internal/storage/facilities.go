package storage

import (
	"context"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/facilities/service"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func facilitySite(site models.Site) *pb.Site {
	return &pb.Site{Id: site.ID, Name: site.Name, Address: site.Address, MeetingPoint: site.MeetingPoint, Clinical: site.Clinical, Revision: site.DirectoryRevision}
}

func (s *Storage) importFacilities(ctx context.Context) error {
	db := s.db.WithContext(ctx)
	var sites []models.Site
	if err := db.Where("id <> ?", models.RemoteRoomID).Find(&sites).Error; err != nil {
		return err
	}
	d := s.directory
	for batch := range slices.Chunk(sites, 100) {
		in := &pb.DirectoryImportRequest{}
		for _, site := range batch {
			in.Sites = append(in.Sites, facilitySite(site))
		}
		if _, err := d.client.DirectoryImport(ctx, signed(in, d.token)); err != nil {
			return directoryError(err)
		}
	}
	availableLinks := db.Joins("JOIN rooms ON rooms.id = department_rooms.room_id").
		Where("NOT rooms.retired OR rooms.directory_revision > 0")
	if err := s.importRoomDepartments(ctx, availableLinks); err != nil {
		return err
	}
	return db.Exec("UPDATE room_directory_cursor SET legacy_imported = true WHERE singleton").Error
}

func (s *Storage) importRoomDepartments(ctx context.Context, query *gorm.DB) error {
	var links []DepartmentRoom
	if err := query.Order("room_id, department_id").Find(&links).Error; err != nil {
		return err
	}
	var rooms []*pb.LegacyRoomDepartments
	for _, link := range links {
		if len(rooms) == 0 || rooms[len(rooms)-1].RoomId != link.RoomID {
			rooms = append(rooms, &pb.LegacyRoomDepartments{RoomId: link.RoomID})
		}
		room := rooms[len(rooms)-1]
		room.DepartmentIds = append(room.DepartmentIds, link.DepartmentID)
	}
	d := s.directory
	for batch := range slices.Chunk(rooms, 100) {
		if _, err := d.client.DirectoryImport(ctx, signed(&pb.DirectoryImportRequest{RoomDepartments: batch}, d.token)); err != nil {
			return directoryError(err)
		}
	}
	return nil
}

func (s *Storage) syncSites(ctx context.Context, knownRevision int64) error {
	db := s.db.WithContext(ctx)
	var pending []models.Site
	if err := db.Where("directory_pending AND id <> ?", models.RemoteRoomID).Find(&pending).Error; err != nil {
		return err
	}
	d := s.directory
	for _, site := range pending {
		_, err := d.client.SiteSave(ctx, signed(&pb.SiteSaveRequest{Site: facilitySite(site)}, d.token))
		if err != nil && connect.CodeOf(err) != connect.CodeAborted {
			return directoryError(err)
		}
	}
	fetchRevision := knownRevision
	if len(pending) > 0 {
		fetchRevision = 0
	}
	update, err := s.fetchSites(ctx, fetchRevision)
	if err != nil {
		return err
	}
	return s.applySites(ctx, update, knownRevision)
}

type siteRefresh struct {
	revision int64
	changed  bool
	sites    []*pb.Site
}

func (s *Storage) fetchSites(ctx context.Context, knownRevision int64) (siteRefresh, error) {
	in := &pb.SiteFetchRequest{Limit: 100, KnownCatalogRevision: knownRevision}
	var update siteRefresh
	for {
		res, err := s.directory.client.SiteFetch(ctx, signed(in, s.directory.token))
		if err != nil {
			return update, directoryError(err)
		}
		if in.AfterId == "" {
			update.revision = res.Msg.CatalogRevision
			update.changed = update.revision == 0 || update.revision != knownRevision
			if !update.changed {
				return update, nil
			}
		}
		update.sites = append(update.sites, res.Msg.Sites...)
		in.AfterId = res.Msg.NextAfterId
		if in.AfterId == "" {
			return update, nil
		}
	}
}

func (s *Storage) applySites(ctx context.Context, update siteRefresh, knownRevision int64) error {
	if !update.changed {
		return nil
	}
	for batch := range slices.Chunk(update.sites, 100) {
		if err := s.projectSites(ctx, batch); err != nil {
			return err
		}
	}
	db := s.db.WithContext(ctx)
	if update.revision != knownRevision {
		if err := db.Exec("UPDATE room_directory_cursor SET site_catalog_revision = ? WHERE singleton", update.revision).Error; err != nil {
			return err
		}
	}
	return db.Exec("UPDATE rooms SET site_id = sites.id FROM sites WHERE rooms.site_id IS NULL AND rooms.directory_site_id = sites.id").Error
}

func (s *Storage) projectSites(ctx context.Context, sites []*pb.Site) error {
	if len(sites) == 0 {
		return nil
	}
	rows := make([]map[string]any, 0, len(sites))
	for _, site := range sites {
		rows = append(rows, map[string]any{
			"id": site.Id, "name": site.Name, "address": site.Address, "meeting_point": site.MeetingPoint,
			"clinical": site.Clinical, "archived": site.Archived, "directory_revision": site.Revision, "directory_pending": false,
		})
	}
	return s.db.WithContext(ctx).Table("sites").Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "id"}},
		DoUpdates: clause.AssignmentColumns([]string{"name", "address", "meeting_point", "clinical", "archived", "directory_revision", "directory_pending"}),
		Where: clause.Where{Exprs: []clause.Expression{clause.Expr{SQL: `sites.directory_revision < excluded.directory_revision OR sites.directory_pending
			OR (sites.directory_revision = excluded.directory_revision AND sites.archived <> excluded.archived)`}}},
	}).Create(&rows).Error
}
