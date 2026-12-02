package rooms

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type Service struct{ db *gorm.DB }

func New(db *gorm.DB) *Service { return &Service{db: db} }

type version struct {
	RoomID    string
	Revision  int64
	Details   string
	Archived  bool
	ChangedAt time.Time
}

func (v version) record() (*pb.RoomRecord, error) {
	r := &pb.Room{}
	if err := protojson.Unmarshal([]byte(v.Details), r); err != nil {
		return nil, err
	}
	return &pb.RoomRecord{Room: r, Revision: v.Revision, Archived: v.Archived, ChangedAt: v.ChangedAt.UTC().Format(time.RFC3339Nano)}, nil
}

func invalid(msg string) error { return connect.NewError(connect.CodeInvalidArgument, errors.New(msg)) }

func validate(r *pb.Room) error {
	if strings.TrimSpace(r.GetId()) == "" || r.Id != strings.TrimSpace(r.Id) || len(r.Id) > 128 || r.Id == "schedula-remote" || r.SiteId == "schedula-remote" || strings.TrimSpace(r.Name) == "" {
		return invalid("укажите код и название физического помещения")
	}
	if r.Purpose != pb.RoomPurpose_ROOM_PURPOSE_TEACHING && r.Purpose != pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		return invalid("выберите назначение помещения")
	}
	if _, known := pb.RoomOwnership_name[int32(r.Ownership)]; !known {
		return invalid("укажите принадлежность помещения")
	}
	if r.Capacity != nil && *r.Capacity < 1 {
		return invalid("вместимость должна быть положительной")
	}
	if (r.OpensAt == nil) != (r.ClosesAt == nil) || r.OpensAt != nil && (r.GetOpensAt() < 0 || r.GetClosesAt() > 1440 || r.GetOpensAt() >= r.GetClosesAt()) {
		return invalid("проверьте начало и конец рабочего дня")
	}
	intervals := slices.Clone(r.Closures)
	slices.SortFunc(intervals, func(a, b *pb.Closure) int { return strings.Compare(a.GetDateFrom(), b.GetDateFrom()) })
	last := ""
	for _, c := range intervals {
		_, fromErr := time.Parse(time.DateOnly, c.GetDateFrom())
		_, toErr := time.Parse(time.DateOnly, c.GetDateTo())
		if fromErr != nil || toErr != nil || c.DateTo < c.DateFrom || c.DateFrom <= last {
			return invalid("проверьте даты и пересечения периодов закрытия")
		}
		last = c.DateTo
	}
	return nil
}

func latest(db *gorm.DB, id string) (version, error) {
	var v version
	err := db.Table("current_rooms").Where("room_id = ?", id).Take(&v).Error
	return v, err
}

func (s *Service) RoomByID(ctx context.Context, req *connect.Request[pb.RoomByIDRequest]) (*connect.Response[pb.RoomRecord], error) {
	v, err := latest(s.db.WithContext(ctx), req.Msg.Id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("помещение не найдено"))
	}
	if err != nil {
		return nil, err
	}
	record, err := v.record()
	return connect.NewResponse(record), err
}

func pageSize(n int32) (int, error) {
	if n < 0 || n > 500 {
		return 0, invalid("размер страницы должен быть от 1 до 500")
	}
	if n == 0 {
		return 100, nil
	}
	return int(n), nil
}

func records(query *gorm.DB) ([]*pb.RoomRecord, error) {
	var rows []version
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}
	result := make([]*pb.RoomRecord, 0, len(rows))
	for _, v := range rows {
		r, err := v.record()
		if err != nil {
			return nil, err
		}
		result = append(result, r)
	}
	return result, nil
}

func (s *Service) RoomFetch(ctx context.Context, req *connect.Request[pb.RoomFetchRequest]) (*connect.Response[pb.RoomFetchResponse], error) {
	in := req.Msg
	limit, err := pageSize(in.Limit)
	if err != nil {
		return nil, err
	}
	q := s.db.WithContext(ctx).Table("current_rooms").Where("room_id > ?", in.AfterId)
	if in.Purpose != 0 {
		q = q.Where("details->>'purpose' = ?", in.Purpose.String())
	}
	if in.Ownership != 0 {
		q = q.Where("details->>'ownership' = ?", in.Ownership.String())
	}
	if in.Archived != nil {
		q = q.Where("archived = ?", *in.Archived)
	}
	rooms, err := records(q.Order("room_id").Limit(limit + 1))
	if err != nil {
		return nil, err
	}
	out := &pb.RoomFetchResponse{Rooms: rooms}
	if len(rooms) > limit {
		out.Rooms = rooms[:limit]
		out.NextAfterId = rooms[limit-1].Room.Id
	}
	return connect.NewResponse(out), nil
}

func (s *Service) RoomChangesFetch(ctx context.Context, req *connect.Request[pb.RoomChangesFetchRequest]) (*connect.Response[pb.RoomChangesFetchResponse], error) {
	in := req.Msg
	limit, err := pageSize(in.Limit)
	if err != nil {
		return nil, err
	}
	q := s.db.WithContext(ctx).Table("room_versions").Where("revision > ?", in.AfterRevision)
	if in.RoomId != "" {
		q = q.Where("room_id = ?", in.RoomId)
	}
	rows, err := records(q.Order("revision").Limit(limit))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.RoomChangesFetchResponse{Changes: rows}), nil
}

func (s *Service) save(ctx context.Context, id string, expected int64, details *pb.Room, archive *bool) (*connect.Response[pb.RoomRecord], error) {
	var result *pb.RoomRecord
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(748595201)").Error; err != nil {
			return err
		}
		v, err := latest(tx, id)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if archive != nil {
				return connect.NewError(connect.CodeNotFound, errors.New("помещение не найдено"))
			}
		} else if err != nil {
			return err
		}
		if expected != v.Revision {
			return connect.NewError(connect.CodeAborted, errors.New("карточка уже изменилась, обновите список"))
		}
		if archive != nil {
			if v.Archived == *archive {
				result, err = v.record()
				return err
			}
			v.Archived = *archive
		} else {
			if v.Revision != 0 {
				previous, err := v.record()
				if err != nil {
					return err
				}
				if proto.Equal(previous.Room, details) {
					result = previous
					return nil
				}
			}
			encoded, err := protojson.Marshal(details)
			if err != nil {
				return err
			}
			v.Details = string(encoded)
		}
		if err := tx.Raw("INSERT INTO room_versions (room_id, details, archived) VALUES (?, ?::jsonb, ?) RETURNING *", id, v.Details, v.Archived).Scan(&v).Error; err != nil {
			return err
		}
		result, err = v.record()
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(result), nil
}

func (s *Service) RoomSave(ctx context.Context, req *connect.Request[pb.RoomSaveRequest]) (*connect.Response[pb.RoomRecord], error) {
	if err := validate(req.Msg.Room); err != nil {
		return nil, err
	}
	return s.save(ctx, req.Msg.Room.Id, req.Msg.ExpectedRevision, req.Msg.Room, nil)
}

func (s *Service) RoomArchive(ctx context.Context, req *connect.Request[pb.RoomArchiveRequest]) (*connect.Response[pb.RoomRecord], error) {
	return s.save(ctx, req.Msg.Id, req.Msg.ExpectedRevision, nil, &req.Msg.Archived)
}
