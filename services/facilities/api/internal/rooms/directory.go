package rooms

import (
	"context"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *Service) RoomTypeFetch(ctx context.Context, _ *connect.Request[pb.RoomTypeFetchRequest]) (*connect.Response[pb.RoomTypeFetchResponse], error) {
	out := &pb.RoomTypeFetchResponse{}
	if err := s.db.WithContext(ctx).Table("room_types").Order("code").Find(&out.Types).Error; err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}

func (s *Service) RoomEquipmentFetch(ctx context.Context, _ *connect.Request[pb.RoomEquipmentFetchRequest]) (*connect.Response[pb.RoomEquipmentFetchResponse], error) {
	out := &pb.RoomEquipmentFetchResponse{}
	if err := s.db.WithContext(ctx).Table("room_equipment").Order("name").Pluck("name", &out.Names).Error; err != nil {
		return nil, err
	}
	return connect.NewResponse(out), nil
}

func (s *Service) RoomEquipmentSave(ctx context.Context, req *connect.Request[pb.RoomEquipmentSaveRequest]) (*connect.Response[pb.RoomEquipmentSaveResponse], error) {
	name := strings.TrimSpace(req.Msg.Name)
	if name == "" {
		return nil, invalid("укажите название оборудования")
	}
	if err := s.write(ctx, func(tx *gorm.DB) error {
		return tx.Exec("INSERT INTO room_equipment (name) VALUES (?) ON CONFLICT DO NOTHING", name).Error
	}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.RoomEquipmentSaveResponse{}), nil
}

func (s *Service) RoomEquipmentDelete(ctx context.Context, req *connect.Request[pb.RoomEquipmentDeleteRequest]) (*connect.Response[pb.RoomEquipmentDeleteResponse], error) {
	name := req.Msg.Name
	if strings.TrimSpace(name) == "" {
		return nil, invalid("укажите название оборудования")
	}
	if err := s.write(ctx, func(tx *gorm.DB) error {
		var used bool
		if err := tx.Raw("SELECT EXISTS (SELECT 1 FROM current_rooms WHERE details->'equipment' @> jsonb_build_array(?::text))", name).Scan(&used).Error; err != nil {
			return err
		}
		if used {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("оборудование указано в карточках помещений, включая архивные. Сначала уберите его из карточек"))
		}
		return tx.Exec("DELETE FROM room_equipment WHERE name = ?", name).Error
	}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.RoomEquipmentDeleteResponse{}), nil
}

func legacyEquipment(names []string) []string {
	result := make([]string, 0, len(names))
	seen := make(map[string]bool, len(names))
	for _, name := range names {
		if strings.TrimSpace(name) != "" && !seen[name] {
			result = append(result, name)
			seen[name] = true
		}
	}
	return result
}

func checkRoomEquipment(tx *gorm.DB, names []string, fromDirectory bool) error {
	if len(names) == 0 {
		return nil
	}
	if fromDirectory {
		var count int64
		if err := tx.Table("room_equipment").Where("name IN ?", names).Count(&count).Error; err != nil {
			return err
		}
		if count != int64(len(names)) {
			return invalid("выберите оборудование из справочника без повторов")
		}
		return nil
	}
	rows := make([]map[string]any, 0, len(names))
	for _, name := range names {
		rows = append(rows, map[string]any{"name": name})
	}
	return tx.Table("room_equipment").Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(rows, 500).Error
}

func validateSite(site *pb.Site) error {
	id := site.GetId()
	if id == "" || id != strings.TrimSpace(id) || id == "schedula-remote" ||
		strings.TrimSpace(site.GetName()) == "" || strings.TrimSpace(site.GetAddress()) == "" {
		return invalid("укажите код, название и адрес корпуса")
	}
	if site.Clinical && len(site.GetFloors().GetNumbers()) != 0 {
		return invalid("для клинической базы этажи не указываются")
	}
	return nil
}

type siteRow struct {
	ID           string
	Name         string
	Address      string
	MeetingPoint string
	Clinical     bool
	Revision     int64
	Archived     bool
	Floors       []int32 `gorm:"serializer:json"`
}

func (row siteRow) site() *pb.Site {
	site := &pb.Site{Id: row.ID, Name: row.Name, Address: row.Address, MeetingPoint: row.MeetingPoint, Clinical: row.Clinical, Revision: row.Revision, Archived: row.Archived}
	if !row.Clinical {
		site.Floors = &pb.SiteFloors{Numbers: row.Floors}
	}
	return site
}

func siteFloors(site *pb.Site) []int32 {
	floors := append([]int32{}, site.GetFloors().GetNumbers()...)
	slices.Sort(floors)
	return slices.Compact(floors)
}

func (s *Service) SiteFetch(ctx context.Context, req *connect.Request[pb.SiteFetchRequest]) (*connect.Response[pb.SiteFetchResponse], error) {
	limit, err := pageSize(req.Msg.Limit)
	if err != nil {
		return nil, err
	}
	out := &pb.SiteFetchResponse{}
	db := s.db.WithContext(ctx)
	if req.Msg.AfterId == "" {
		if err := db.Table("site_catalog_revision").Select("revision").Where("singleton").Take(&out.CatalogRevision).Error; err != nil {
			return nil, err
		}
		if req.Msg.KnownCatalogRevision == out.CatalogRevision {
			return connect.NewResponse(out), nil
		}
	}
	var rows []siteRow
	q := db.Table("sites").Where("id > ?", req.Msg.AfterId)
	q = whereIn(q, "id", req.Msg.SiteIds)
	if req.Msg.Archived != nil {
		q = q.Where("archived = ?", *req.Msg.Archived)
	}
	if err := q.Order("id").Limit(limit + 1).Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) > limit {
		rows = rows[:limit]
		out.NextAfterId = rows[limit-1].ID
	}
	for _, row := range rows {
		out.Sites = append(out.Sites, row.site())
	}
	return connect.NewResponse(out), nil
}

func insertSite(db *gorm.DB, row *siteRow) error {
	row.Revision = 1
	return db.Table("sites").Clauses(clause.OnConflict{DoNothing: true}).Create(row).Error
}

func checkAssignedFloors(tx *gorm.DB, siteID string, floors []int32) error {
	var assigned []int32
	err := tx.Table("current_rooms").Where("COALESCE(details->>'siteId', '') = ? AND details->>'ownership' IS DISTINCT FROM ? AND details->>'floor' IS NOT NULL",
		siteID, pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL.String()).Distinct("(details->>'floor')::integer").Pluck("(details->>'floor')::integer", &assigned).Error
	if err != nil {
		return err
	}
	for _, floor := range assigned {
		if !slices.Contains(floors, floor) {
			return invalid("сохраните в справочнике этажи, указанные в карточках помещений корпуса")
		}
	}
	return nil
}

func changedSite() error {
	return connect.NewError(connect.CodeAborted, errors.New("корпус уже изменился, обновите справочник"))
}

func (s *Service) SiteSave(ctx context.Context, req *connect.Request[pb.SiteSaveRequest]) (*connect.Response[pb.SiteSaveResponse], error) {
	site := req.Msg.Site
	if err := validateSite(site); err != nil {
		return nil, err
	}
	desired := siteRow{ID: site.Id, Name: site.Name, Address: site.Address, MeetingPoint: site.MeetingPoint, Clinical: site.Clinical, Floors: siteFloors(site)}
	err := s.write(ctx, func(tx *gorm.DB) error {
		var current siteRow
		err := tx.Table("sites").Where("id = ?", site.Id).Take(&current).Error
		if errors.Is(err, gorm.ErrRecordNotFound) && site.Revision == 0 {
			return insertSite(tx, &desired)
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		desired.Revision = current.Revision
		desired.Archived = current.Archived
		if !desired.Clinical && site.Floors == nil {
			desired.Floors = current.Floors
		}
		if proto.Equal(desired.site(), current.site()) {
			return nil
		}
		if current.Revision == 0 || current.Revision != site.Revision {
			return changedSite()
		}
		if !desired.Clinical && (current.Clinical || !slices.Equal(desired.Floors, current.Floors)) {
			if err := checkAssignedFloors(tx, site.Id, desired.Floors); err != nil {
				return err
			}
		}
		desired.Revision++
		return tx.Table("sites").Where("id = ?", site.Id).
			Select("name", "address", "meeting_point", "clinical", "revision", "floors").Updates(&desired).Error
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.SiteSaveResponse{Site: desired.site()}), nil
}

func (s *Service) SiteArchive(ctx context.Context, req *connect.Request[pb.SiteArchiveRequest]) (*connect.Response[pb.Site], error) {
	in := req.Msg
	var site siteRow
	err := s.write(ctx, func(tx *gorm.DB) error {
		err := tx.Table("sites").Where("id = ?", in.Id).Take(&site).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("корпус или клиническая база не найдены"))
		}
		if err != nil {
			return err
		}
		if site.Revision != in.ExpectedRevision {
			return changedSite()
		}
		if site.Archived == in.Archived {
			return nil
		}
		return tx.Raw("UPDATE sites SET archived = ?, revision = revision + 1 WHERE id = ? RETURNING *", in.Archived, in.Id).Scan(&site).Error
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(site.site()), nil
}

func (s *Service) DirectoryImport(ctx context.Context, req *connect.Request[pb.DirectoryImportRequest]) (*connect.Response[pb.DirectoryImportResponse], error) {
	err := s.write(ctx, func(tx *gorm.DB) error {
		for _, site := range req.Msg.Sites {
			if err := validateSite(site); err != nil {
				return err
			}
			row := siteRow{ID: site.Id, Name: site.Name, Address: site.Address, MeetingPoint: site.MeetingPoint, Clinical: site.Clinical, Floors: siteFloors(site)}
			if err := insertSite(tx, &row); err != nil {
				return err
			}
		}
		for _, legacy := range req.Msg.RoomDepartments {
			ids := slices.Clone(legacy.GetDepartmentIds())
			slices.Sort(ids)
			ids = slices.Compact(ids)
			if len(ids) == 0 || ids[0] <= 0 {
				return invalid("укажите прежние кафедры")
			}
			_, err := updateRoom(tx, legacy.GetRoomId(), func(record *pb.RoomRecord) error {
				if record.Room == nil {
					return roomNotFound()
				}
				if record.Room.Departments == nil {
					record.Room.Departments = &pb.RoomDepartments{Ids: ids}
				}
				return nil
			})
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.DirectoryImportResponse{}), nil
}
