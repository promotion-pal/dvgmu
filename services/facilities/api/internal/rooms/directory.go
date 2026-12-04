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
)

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
	if err := db.Table("sites").Where("id > ?", req.Msg.AfterId).Order("id").Limit(limit + 1).Find(&out.Sites).Error; err != nil {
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
		if proto.Equal(desired, &current) {
			return nil
		}
		if current.Revision == 0 || current.Revision != site.Revision {
			return connect.NewError(connect.CodeAborted, errors.New("корпус уже изменился, обновите справочник"))
		}
		return tx.Raw(`UPDATE sites SET name = ?, address = ?, meeting_point = ?, clinical = ?, revision = revision + 1
			WHERE id = ? RETURNING *`, site.Name, site.Address, site.MeetingPoint, site.Clinical, site.Id).Scan(&current).Error
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.SiteSaveResponse{Site: &current}), nil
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
