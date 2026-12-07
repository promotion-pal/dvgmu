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
	return nil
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
	q := db.Table("sites").Where("id > ?", req.Msg.AfterId)
	q = whereIn(q, "id", req.Msg.SiteIds)
	if req.Msg.Archived != nil {
		q = q.Where("archived = ?", *req.Msg.Archived)
	}
	if err := q.Order("id").Limit(limit + 1).Find(&out.Sites).Error; err != nil {
		return nil, err
	}
	if len(out.Sites) > limit {
		out.Sites = out.Sites[:limit]
		out.NextAfterId = out.Sites[limit-1].Id
	}
	return connect.NewResponse(out), nil
}

func insertSite(db *gorm.DB, site *pb.Site) *gorm.DB {
	return db.Raw(`INSERT INTO sites (id, name, address, meeting_point, clinical) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (id) DO NOTHING RETURNING *`, site.Id, site.Name, site.Address, site.MeetingPoint, site.Clinical)
}

func changedSite() error {
	return connect.NewError(connect.CodeAborted, errors.New("корпус уже изменился, обновите справочник"))
}

func (s *Service) SiteSave(ctx context.Context, req *connect.Request[pb.SiteSaveRequest]) (*connect.Response[pb.SiteSaveResponse], error) {
	site := req.Msg.Site
	if err := validateSite(site); err != nil {
		return nil, err
	}
	var current pb.Site
	err := s.write(ctx, func(tx *gorm.DB) error {
		err := tx.Table("sites").Where("id = ?", site.Id).Take(&current).Error
		if errors.Is(err, gorm.ErrRecordNotFound) && site.Revision == 0 {
			return insertSite(tx, site).Scan(&current).Error
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		desired := proto.CloneOf(site)
		desired.Revision = current.Revision
		desired.Archived = current.Archived
		if proto.Equal(desired, &current) {
			return nil
		}
		if current.Revision == 0 || current.Revision != site.Revision {
			return changedSite()
		}
		return tx.Raw(`UPDATE sites SET name = ?, address = ?, meeting_point = ?, clinical = ?, revision = revision + 1
			WHERE id = ? RETURNING *`, site.Name, site.Address, site.MeetingPoint, site.Clinical, site.Id).Scan(&current).Error
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.SiteSaveResponse{Site: &current}), nil
}

func (s *Service) SiteArchive(ctx context.Context, req *connect.Request[pb.SiteArchiveRequest]) (*connect.Response[pb.Site], error) {
	in := req.Msg
	var site pb.Site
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
	return connect.NewResponse(&site), nil
}

func (s *Service) DirectoryImport(ctx context.Context, req *connect.Request[pb.DirectoryImportRequest]) (*connect.Response[pb.DirectoryImportResponse], error) {
	err := s.write(ctx, func(tx *gorm.DB) error {
		for _, site := range req.Msg.Sites {
			if err := validateSite(site); err != nil {
				return err
			}
			if err := insertSite(tx, site).Scan(new(pb.Site)).Error; err != nil {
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
