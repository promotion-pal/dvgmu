package rooms

import (
	"context"
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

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
	Profile   *string
	Archived  bool
	ChangedAt time.Time
	Clinical  bool
}

func (v version) record() (*pb.RoomRecord, error) {
	r := &pb.Room{}
	if err := protojson.Unmarshal([]byte(v.Details), r); err != nil {
		return nil, err
	}
	if v.Profile != nil {
		r.Profile = &pb.RoomProfile{}
		if err := protojson.Unmarshal([]byte(*v.Profile), r.Profile); err != nil {
			return nil, err
		}
	}
	if r.Purpose == pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		r.Capacity = nil
	}
	if v.Clinical {
		r.Floor = nil
	}
	r.Equipment = legacyEquipment(r.Equipment)
	return &pb.RoomRecord{Room: r, Revision: v.Revision, Archived: v.Archived, ChangedAt: v.ChangedAt.UTC().Format(time.RFC3339Nano)}, nil
}

func invalid(msg string) error { return connect.NewError(connect.CodeInvalidArgument, errors.New(msg)) }

func validate(r, previous *pb.Room) error {
	if strings.TrimSpace(r.GetId()) == "" || r.Id != strings.TrimSpace(r.Id) || len(r.Id) > 128 || r.Id == "schedula-remote" || r.SiteId == "schedula-remote" || strings.TrimSpace(r.Name) == "" {
		return invalid("укажите код и название физического помещения")
	}
	keepUnspecified := previous != nil && previous.Purpose == pb.RoomPurpose_ROOM_PURPOSE_UNSPECIFIED && r.Purpose == previous.Purpose
	if !keepUnspecified && r.Purpose != pb.RoomPurpose_ROOM_PURPOSE_TEACHING && r.Purpose != pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		return invalid("выберите назначение помещения")
	}
	if _, known := pb.RoomOwnership_name[int32(r.Ownership)]; !known {
		return invalid("укажите принадлежность помещения")
	}
	if r.Capacity != nil && *r.Capacity < 1 {
		return invalid("вместимость должна быть положительной")
	}
	if profile := r.Profile; profile != nil {
		if area := profile.AreaM2; area != nil && (*area <= 0 || math.IsNaN(*area) || math.IsInf(*area, 0)) {
			return invalid("площадь должна быть положительным числом")
		}
		if id := profile.ResponsibleDepartmentId; id != nil && (*id == 0 || mdm.UserEmployeeDepartment_name[*id] == "") {
			return invalid("выберите ответственное подразделение из справочника")
		}
		if utf8.RuneCountInString(profile.ResponsibleContact) > 256 {
			return invalid("контакт ответственного не должен превышать 256 символов")
		}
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

const currentVersion = "current_rooms.*, (SELECT profile FROM room_versions WHERE revision = current_rooms.revision) AS profile"

func latest(db *gorm.DB, id string) (version, error) {
	var v version
	err := db.Table("current_rooms").Select(currentVersion).Where("room_id = ?", id).Take(&v).Error
	return v, err
}

func currentRoomQuery(db *gorm.DB) *gorm.DB {
	return db.Table("current_rooms").Select(currentVersion + ", COALESCE(sites.clinical, FALSE) AS clinical").
		Joins("LEFT JOIN sites ON sites.id = COALESCE(details->>'siteId', '')")
}

func (s *Service) RoomByID(ctx context.Context, req *connect.Request[pb.RoomByIDRequest]) (*connect.Response[pb.RoomRecord], error) {
	var v version
	err := currentRoomQuery(s.db.WithContext(ctx)).Where("room_id = ?", req.Msg.Id).Take(&v).Error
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

func whereIn[T any](q *gorm.DB, column string, values []T) *gorm.DB {
	if len(values) == 0 {
		return q
	}
	return q.Where(column+" IN ?", values)
}

func enumNames[T interface{ String() string }](values []T) []string {
	names := make([]string, len(values))
	for i, value := range values {
		names[i] = value.String()
	}
	return names
}

func (s *Service) RoomFetch(ctx context.Context, req *connect.Request[pb.RoomFetchRequest]) (*connect.Response[pb.RoomFetchResponse], error) {
	in := req.Msg
	limit, err := pageSize(in.Limit)
	if err != nil {
		return nil, err
	}
	q := currentRoomQuery(s.db.WithContext(ctx)).Where("room_id > ?", in.AfterId)
	purposes := in.Purposes
	if len(purposes) == 0 && in.Purpose != 0 {
		purposes = []pb.RoomPurpose{in.Purpose}
	}
	q = whereIn(q, "COALESCE(details->>'purpose', 'ROOM_PURPOSE_UNSPECIFIED')", enumNames(purposes))
	ownerships := in.Ownerships
	if len(ownerships) == 0 && in.Ownership != 0 {
		ownerships = []pb.RoomOwnership{in.Ownership}
	}
	q = whereIn(q, "COALESCE(details->>'ownership', 'ROOM_OWNERSHIP_UNSPECIFIED')", enumNames(ownerships))
	types := in.TypeCodes
	if len(types) == 0 && in.TypeCode != "" {
		types = []string{in.TypeCode}
	}
	q = whereIn(q, "COALESCE(details->>'typeCode', '')", types)
	sites := in.SiteIds
	if len(sites) == 0 && in.SiteId != nil {
		sites = []string{*in.SiteId}
	}
	q = whereIn(q, "COALESCE(details->>'siteId', '')", sites)
	q = whereIn(q, "room_id", in.RoomIds)
	if in.Archived != nil {
		q = q.Where("current_rooms.archived = ?", *in.Archived)
	}
	if in.SiteArchived != nil {
		q = q.Where("COALESCE(sites.archived, FALSE) = ?", *in.SiteArchived)
	}
	floors := in.Floors
	if len(floors) == 0 && in.Floor != nil {
		floors = []int32{*in.Floor}
	}
	floorValues := make([]string, len(floors))
	for i, floor := range floors {
		floorValues[i] = strconv.Itoa(int(floor))
	}
	page := q.Session(&gorm.Session{})
	if len(floorValues) != 0 {
		page = whereIn(page.Where("sites.clinical IS NOT TRUE"), "details->>'floor'", floorValues)
	}
	rooms, err := records(page.Order("room_id").Limit(limit + 1))
	if err != nil {
		return nil, err
	}
	out := &pb.RoomFetchResponse{Rooms: rooms}
	if len(rooms) > limit {
		out.Rooms = rooms[:limit]
		out.NextAfterId = rooms[limit-1].Room.Id
	}
	if in.IncludeAvailableFloors && in.AfterId == "" {
		if len(floors) == 0 && len(rooms) <= limit {
			for _, record := range rooms {
				if floor := record.Room.Floor; floor != nil {
					out.AvailableFloors = append(out.AvailableFloors, *floor)
				}
			}
			slices.Sort(out.AvailableFloors)
			out.AvailableFloors = slices.Compact(out.AvailableFloors)
		} else {
			floor := "(details->>'floor')::integer"
			if err := q.Where("sites.clinical IS NOT TRUE AND details->>'floor' IS NOT NULL").
				Distinct(floor).Order(floor).Pluck(floor, &out.AvailableFloors).Error; err != nil {
				return nil, err
			}
		}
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
	ids := in.RoomIds
	if len(ids) == 0 && in.RoomId != "" {
		ids = []string{in.RoomId}
	}
	q = whereIn(q, "room_id", ids)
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
	var saved version
	err = tx.Raw("INSERT INTO room_versions (room_id, details, archived) VALUES (?, ?::jsonb, ?) RETURNING *", id, string(encoded), next.Archived).Scan(&saved).Error
	if err != nil {
		return nil, err
	}
	return saved.record()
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

func setDepartments(record *pb.RoomRecord, ids []int32) error {
	ids = slices.Clone(ids)
	slices.Sort(ids)
	for _, id := range ids {
		if !strings.HasPrefix(mdm.UserEmployeeDepartment_name[id], "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_") {
			return invalid("выберите кафедру")
		}
		if record.Archived && !slices.Contains(record.Room.GetDepartments().GetIds(), id) {
			return invalid("помещение находится в архиве")
		}
	}
	record.Room.Departments = &pb.RoomDepartments{Ids: slices.Compact(ids)}
	return nil
}

func setDepartment(record *pb.RoomRecord, department int32) error {
	if department == 0 {
		return setDepartments(record, nil)
	}
	return setDepartments(record, []int32{department})
}

func setRoomPlacement(tx *gorm.DB, room, previous *pb.Room, placement *pb.RoomPlacement) error {
	if placement == nil {
		room.Floor, room.RoomNumber = nil, ""
		if previous != nil && room.SiteId == previous.SiteId && (room.SiteId != "" || room.Location == previous.Location) {
			room.Floor, room.RoomNumber = previous.Floor, previous.RoomNumber
		}
		checkFloor := room.Floor != nil && room.Ownership != pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL && previous.GetOwnership() != room.Ownership
		if room.SiteId == "" || room.SiteId == previous.GetSiteId() && !checkFloor {
			return nil
		}
	} else {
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
	}
	var site siteRow
	err := tx.Table("sites").Where("id = ?", room.SiteId).Take(&site).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		if placement == nil {
			return nil
		}
		if room.SiteId != previous.GetSiteId() {
			return invalid("выберите корпус или клиническую базу из справочника")
		}
		room.Location = previous.GetLocation()
		return nil
	}
	if err != nil {
		return err
	}
	if site.Archived && room.SiteId != previous.GetSiteId() {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("корпус или клиническая база находится в архиве"))
	}
	if room.Floor != nil {
		if site.Clinical {
			return invalid("для клинической базы этаж не указывается")
		}
		if room.Ownership != pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL && !slices.Contains(site.Floors, *room.Floor) {
			return invalid("выберите этаж из справочника корпуса")
		}
	}
	return nil
}

type roomPlacementKey struct {
	siteID  string
	address string
	number  string
}

func normalizeRoomLocation(value string) string {
	return strings.ReplaceAll(strings.ToLower(strings.Join(strings.Fields(value), " ")), "ё", "е")
}

func normalizeRoomNumber(value string) string {
	number := normalizeRoomLocation(value)
	for _, prefix := range []string{"№", "no.", "no"} {
		if suffix, found := strings.CutPrefix(number, prefix); found {
			suffix = strings.TrimSpace(suffix)
			if suffix != "" && suffix[0] >= '0' && suffix[0] <= '9' {
				return suffix
			}
			break
		}
	}
	return number
}

func placementKey(room *pb.Room) roomPlacementKey {
	key := roomPlacementKey{siteID: room.GetSiteId(), number: normalizeRoomNumber(room.GetRoomNumber())}
	if key.siteID == "" {
		key.address = normalizeRoomLocation(room.GetLocation())
	}
	return key
}

func checkRoomPlacement(tx *gorm.DB, room, previous *pb.Room) error {
	key := placementKey(room)
	if key.number == "" || (key.siteID == "" && key.address == "") || key == placementKey(previous) {
		return nil
	}
	var candidates []struct {
		Address string
		Number  string
	}
	err := tx.Table("current_rooms").Select("COALESCE(details->>'location', '') AS address, details->>'roomNumber' AS number").
		Where("COALESCE(details->>'siteId', '') = ? AND room_id <> ? AND details->>'roomNumber' <> ''", key.siteID, room.Id).
		Find(&candidates).Error
	if err != nil {
		return err
	}
	for _, candidate := range candidates {
		if normalizeRoomNumber(candidate.Number) == key.number &&
			(key.siteID != "" || normalizeRoomLocation(candidate.Address) == key.address) {
			return connect.NewError(connect.CodeAlreadyExists, errors.New("помещение с таким номером уже есть в этом корпусе или по этому адресу"))
		}
	}
	return nil
}

func requireActiveTeachingRoom(tx *gorm.DB, room *pb.Room, archived bool) error {
	if err := checkTeachingSite(tx, room, archived); err != nil {
		return err
	}
	if room.SiteId == "" && strings.TrimSpace(room.Location) == "" {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("укажите полный адрес помещения"))
	}
	return nil
}

// Existing teaching rooms may predate the requirement for a street address.
func checkTeachingSite(tx *gorm.DB, room *pb.Room, archived bool) error {
	if archived || room.GetPurpose() != pb.RoomPurpose_ROOM_PURPOSE_TEACHING {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("выберите действующее учебное помещение"))
	}
	if room.SiteId == "" {
		return nil
	}
	var site siteRow
	err := tx.Table("sites").Select("archived").Where("id = ?", room.SiteId).Take(&site).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && site.Archived) {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("выберите действующий корпус или клиническую базу"))
	}
	return err
}

func (s *Service) RoomProfileSave(ctx context.Context, req *connect.Request[pb.RoomSaveRequest]) (*connect.Response[pb.RoomRecord], error) {
	return s.RoomSave(ctx, req)
}

func (s *Service) RoomSave(ctx context.Context, req *connect.Request[pb.RoomSaveRequest]) (*connect.Response[pb.RoomRecord], error) {
	in := req.Msg
	room := proto.CloneOf(in.Room)
	if room.GetPurpose() == pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING {
		room.Capacity = nil
	}
	if profile := room.GetProfile(); profile != nil {
		profile.ResponsibleContact = strings.TrimSpace(profile.ResponsibleContact)
	}
	return s.changeRoom(ctx, room.GetId(), func(tx *gorm.DB, record *pb.RoomRecord) error {
		if record.Revision != in.ExpectedRevision {
			return changedRoom()
		}
		if err := validate(room, record.Room); err != nil {
			return err
		}
		if code := room.GetTypeCode(); code != "" {
			var count int64
			if err := tx.Table("room_types").Where("code = ?", code).Count(&count).Error; err != nil {
				return err
			}
			if count == 0 {
				return invalid("выберите тип помещения из справочника")
			}
		}
		if err := setRoomPlacement(tx, room, record.Room, in.Placement); err != nil {
			return err
		}
		if in.GetRequireActiveTeaching() {
			previous := record.Room
			if previous != nil && (previous.Purpose != room.Purpose || previous.SiteId != room.SiteId ||
				(room.SiteId == "" && previous.Location != room.Location)) {
				if err := requireActiveTeachingRoom(tx, record.Room, record.Archived); err != nil {
					return err
				}
			}
			if err := requireActiveTeachingRoom(tx, room, record.Archived); err != nil {
				return err
			}
		}
		if err := checkRoomPlacement(tx, room, record.Room); err != nil {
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
		if room.Profile == nil {
			room.Profile = record.Room.GetProfile()
		}
		if room.Description != nil {
			room.Description = new(strings.TrimSpace(*room.Description))
		} else if record.Room != nil {
			room.Description = record.Room.Description
		}
		record.Room = room
		if in.Departments != nil {
			if in.DepartmentId != nil {
				return invalid("укажите один набор кафедр")
			}
			return setDepartments(record, in.Departments.Ids)
		}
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
	result, err := s.changeRoom(ctx, in.RoomId, func(tx *gorm.DB, record *pb.RoomRecord) error {
		if record.Room == nil {
			return roomNotFound()
		}
		if in.ExpectedRevision != nil && record.Revision != *in.ExpectedRevision {
			return changedRoom()
		}
		if in.GetRequireActiveTeaching() {
			if err := requireActiveTeachingRoom(tx, record.Room, record.Archived); err != nil {
				return err
			}
		}
		previous := record.Room.GetDepartments().GetIds()
		if in.Departments != nil {
			if in.DepartmentId != 0 || in.RemoveOnly {
				return invalid("укажите один набор кафедр")
			}
			if !slices.Equal(previous, expected) {
				return changedRoom()
			}
			return setDepartments(record, in.Departments.Ids)
		}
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
