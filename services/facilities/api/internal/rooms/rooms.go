package rooms

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/facilities/service"
	mdm "fesmu/contract/mdm/enum"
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
	if r.Purpose == pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		r.Capacity = nil
	}
	r.Equipment = legacyEquipment(r.Equipment)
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
	if in.TypeCode != "" {
		q = q.Where("details->>'typeCode' = ?", in.TypeCode)
	}
	if in.SiteId != nil {
		q = q.Where("COALESCE(details->>'siteId', '') = ?", *in.SiteId)
	}
	if in.Floor != nil {
		q = q.Where("details->>'floor' = ?", strconv.Itoa(int(*in.Floor)))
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

func (s *Service) write(ctx context.Context, fn func(*gorm.DB) error) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(748595201)").Error; err != nil {
			return err
		}
		return fn(tx)
	})
}

func updateRoom(tx *gorm.DB, id string, change func(*pb.RoomRecord) error) (*pb.RoomRecord, error) {
	v, err := latest(tx, id)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	previous := &pb.RoomRecord{}
	if v.Revision != 0 {
		previous, err = v.record()
		if err != nil {
			return nil, err
		}
	}
	next := proto.CloneOf(previous)
	if err := change(next); err != nil {
		return nil, err
	}
	if next.Archived == previous.Archived && proto.Equal(next.Room, previous.Room) {
		return previous, nil
	}
	encoded, err := protojson.Marshal(next.Room)
	if err != nil {
		return nil, err
	}
	err = tx.Raw("INSERT INTO room_versions (room_id, details, archived) VALUES (?, ?::jsonb, ?) RETURNING *", id, string(encoded), next.Archived).Scan(&v).Error
	if err != nil {
		return nil, err
	}
	return v.record()
}

func (s *Service) changeRoom(ctx context.Context, id string, change func(*gorm.DB, *pb.RoomRecord) error) (*connect.Response[pb.RoomRecord], error) {
	var result *pb.RoomRecord
	err := s.write(ctx, func(tx *gorm.DB) error {
		var err error
		result, err = updateRoom(tx, id, func(record *pb.RoomRecord) error { return change(tx, record) })
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(result), nil
}

func roomNotFound() error {
	return connect.NewError(connect.CodeNotFound, errors.New("помещение не найдено"))
}

func changedRoom() error {
	return connect.NewError(connect.CodeAborted, errors.New("карточка уже изменилась, обновите список"))
}

func setDepartment(record *pb.RoomRecord, department int32) error {
	departments := &pb.RoomDepartments{}
	if department != 0 {
		if !strings.HasPrefix(mdm.UserEmployeeDepartment_name[department], "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_") {
			return invalid("выберите кафедру")
		}
		if record.Archived {
			return invalid("помещение находится в архиве")
		}
		departments.Ids = []int32{department}
	}
	record.Room.Departments = departments
	return nil
}

func setRoomPlacement(tx *gorm.DB, room, previous *pb.Room, placement *pb.RoomPlacement) error {
	if placement == nil {
		room.Floor, room.RoomNumber = nil, ""
		if previous != nil && room.SiteId == previous.SiteId && (room.SiteId != "" || room.Location == previous.Location) {
			room.Floor, room.RoomNumber = previous.Floor, previous.RoomNumber
		}
		return nil
	}
	room.SiteId, room.Location = placement.SiteId, strings.TrimSpace(placement.Address)
	room.Floor, room.RoomNumber = placement.Floor, strings.TrimSpace(placement.RoomNumber)
	if room.SiteId == "" {
		if room.Location == "" && (previous == nil || previous.SiteId != "" || previous.Location != "") {
			return invalid("укажите полный адрес помещения")
		}
		return nil
	}
	if room.Location != "" {
		return invalid("укажите корпус или клиническую базу либо отдельный адрес")
	}
	var count int64
	if err := tx.Table("sites").Where("id = ?", room.SiteId).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 && room.SiteId != previous.GetSiteId() {
		return invalid("выберите корпус или клиническую базу из справочника")
	}
	if count == 0 {
		room.Location = previous.GetLocation()
	}
	return nil
}

func (s *Service) RoomSave(ctx context.Context, req *connect.Request[pb.RoomSaveRequest]) (*connect.Response[pb.RoomRecord], error) {
	in := req.Msg
	room := proto.CloneOf(in.Room)
	if room.GetPurpose() == pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		room.Capacity = nil
	}
	if err := validate(room); err != nil {
		return nil, err
	}
	if code := in.Room.GetTypeCode(); code != "" {
		var count int64
		if err := s.db.WithContext(ctx).Table("room_types").Where("code = ?", code).Count(&count).Error; err != nil {
			return nil, err
		}
		if count == 0 {
			return nil, invalid("выберите тип помещения из справочника")
		}
	}
	return s.changeRoom(ctx, room.Id, func(tx *gorm.DB, record *pb.RoomRecord) error {
		if record.Revision != in.ExpectedRevision {
			return changedRoom()
		}
		if err := setRoomPlacement(tx, room, record.Room, in.Placement); err != nil {
			return err
		}
		if in.Equipment != nil {
			room.Equipment = slices.Clone(in.Equipment.Names)
		} else {
			room.Equipment = legacyEquipment(room.Equipment)
		}
		if err := checkRoomEquipment(tx, room.Equipment, in.Equipment != nil); err != nil {
			return err
		}
		room.Departments = record.Room.GetDepartments()
		if room.TypeCode == nil && record.Room != nil {
			room.TypeCode = record.Room.TypeCode
		}
		record.Room = room
		if in.DepartmentId != nil {
			return setDepartment(record, *in.DepartmentId)
		}
		return nil
	})
}

func (s *Service) RoomDepartmentSave(ctx context.Context, req *connect.Request[pb.RoomDepartmentSaveRequest]) (*connect.Response[pb.RoomDepartmentSaveResponse], error) {
	in := req.Msg
	expected := slices.Clone(in.ExpectedDepartmentIds)
	slices.Sort(expected)
	result, err := s.changeRoom(ctx, in.RoomId, func(_ *gorm.DB, record *pb.RoomRecord) error {
		if record.Room == nil {
			return roomNotFound()
		}
		previous := record.Room.GetDepartments().GetIds()
		if in.RemoveOnly {
			if slices.Contains(previous, in.DepartmentId) {
				record.Room.Departments.Ids = slices.DeleteFunc(previous, func(id int32) bool { return id == in.DepartmentId })
			}
			return nil
		}
		if len(previous) == 1 && previous[0] == in.DepartmentId {
			return nil
		}
		if !slices.Equal(previous, expected) && !(len(previous) == 0 && in.DepartmentId == 0) {
			return connect.NewError(connect.CodeAborted, errors.New("кафедра помещения изменилась, проверьте текущую привязку"))
		}
		return setDepartment(record, in.DepartmentId)
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&pb.RoomDepartmentSaveResponse{Record: result.Msg}), nil
}

func (s *Service) RoomArchive(ctx context.Context, req *connect.Request[pb.RoomArchiveRequest]) (*connect.Response[pb.RoomRecord], error) {
	in := req.Msg
	return s.changeRoom(ctx, in.Id, func(_ *gorm.DB, record *pb.RoomRecord) error {
		if record.Room == nil {
			return roomNotFound()
		}
		if record.Revision != in.ExpectedRevision {
			return changedRoom()
		}
		record.Archived = in.Archived
		return nil
	})
}
