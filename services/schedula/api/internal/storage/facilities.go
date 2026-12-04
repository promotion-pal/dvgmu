package storage

import (
	"context"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	pb "fesmu/contract/facilities/service"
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
	var links []DepartmentRoom
	if err := db.Order("room_id, department_id").Find(&links).Error; err != nil {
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
	for batch := range slices.Chunk(rooms, 100) {
		if _, err := d.client.DirectoryImport(ctx, signed(&pb.DirectoryImportRequest{RoomDepartments: batch}, d.token)); err != nil {
			return directoryError(err)
		}
	}
	return db.Exec("UPDATE room_directory_cursor SET legacy_imported = true WHERE singleton").Error
}

func (s *Storage) syncSites(ctx context.Context) error {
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
	in := &pb.SiteFetchRequest{Limit: 100}
	for {
		res, err := d.client.SiteFetch(ctx, signed(in, d.token))
		if err != nil {
			return directoryError(err)
		}
		for _, site := range res.Msg.Sites {
			if err := db.Exec(`INSERT INTO sites (id,name,address,meeting_point,clinical,directory_revision,directory_pending)
				VALUES (?, ?, ?, ?, ?, ?, false) ON CONFLICT (id) DO UPDATE SET
				name=excluded.name,address=excluded.address,meeting_point=excluded.meeting_point,clinical=excluded.clinical,
				directory_revision=excluded.directory_revision,directory_pending=false
				WHERE sites.directory_revision < excluded.directory_revision OR sites.directory_pending`,
				site.Id, site.Name, site.Address, site.MeetingPoint, site.Clinical, site.Revision).Error; err != nil {
				return err
			}
		}
		in.AfterId = res.Msg.NextAfterId
		if in.AfterId == "" {
			break
		}
	}
	return db.Exec("UPDATE rooms SET site_id = sites.id FROM sites WHERE rooms.site_id IS NULL AND rooms.directory_site_id = sites.id").Error
}
