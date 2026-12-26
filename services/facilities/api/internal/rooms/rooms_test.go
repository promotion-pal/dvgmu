package rooms

import (
	"crypto/rand"
	"io/fs"
	"math"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"dvgmu/facilities"
	pb "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	mdm "fesmu/contract/mdm/enum"
)

func TestRoomValidation(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*pb.Room)
	}{
		{"missing purpose", func(r *pb.Room) { r.Purpose = pb.RoomPurpose_ROOM_PURPOSE_UNSPECIFIED }},
		{"unknown purpose", func(r *pb.Room) { r.Purpose = 99 }},
		{"zero area", func(r *pb.Room) { r.Profile = &pb.RoomProfile{AreaM2: new(0.0)} }},
		{"negative area", func(r *pb.Room) { r.Profile = &pb.RoomProfile{AreaM2: new(-1.0)} }},
		{"infinite area", func(r *pb.Room) { r.Profile = &pb.RoomProfile{AreaM2: new(math.Inf(1))} }},
		{"NaN area", func(r *pb.Room) { r.Profile = &pb.RoomProfile{AreaM2: new(math.NaN())} }},
		{"unknown department", func(r *pb.Room) { r.Profile = &pb.RoomProfile{ResponsibleDepartmentId: new(int32(-1))} }},
		{"long contact", func(r *pb.Room) { r.Profile = &pb.RoomProfile{ResponsibleContact: strings.Repeat("Я", 257)} }},
		{"negative capacity", func(r *pb.Room) { r.Capacity = new(int32(-1)) }},
		{"missing closing time", func(r *pb.Room) { r.OpensAt = new(int32(480)) }},
		{"overlapping dates", func(r *pb.Room) {
			r.Closures = []*pb.Closure{{DateFrom: "2026-10-10", DateTo: "2026-10-15"}, {DateFrom: "2026-10-15", DateTo: "2026-10-20"}}
		}},
		{"invalid calendar date", func(r *pb.Room) { r.Closures = []*pb.Closure{{DateFrom: "2026-02-29", DateTo: "2026-03-01"}} }},
	} {
		r := &pb.Room{Id: "ext", Name: "Клиника", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL}
		if err := validate(r, nil); err != nil {
			t.Fatal(err)
		}
		tc.change(r)
		if connect.CodeOf(validate(r, nil)) != connect.CodeInvalidArgument {
			t.Error(tc.name)
		}
	}
}

func TestEditImportedRoom(t *testing.T) {
	db := roomDB(t)
	s := New(db)
	ctx := t.Context()
	if err := db.Exec(`INSERT INTO sites (id,name,address,floors) VALUES ('campus','Корпус','','[1]')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO room_versions (room_id,details,archived)
		VALUES ('legacy','{"id":"legacy","name":"Кабинет","siteId":"campus","floor":1,"roomNumber":"101"}',false)`).Error; err != nil {
		t.Fatal(err)
	}
	filter := connect.NewRequest(&pb.RoomFetchRequest{Purposes: []pb.RoomPurpose{pb.RoomPurpose_ROOM_PURPOSE_UNSPECIFIED},
		Ownerships: []pb.RoomOwnership{pb.RoomOwnership_ROOM_OWNERSHIP_UNSPECIFIED}})
	list, err := s.RoomFetch(ctx, filter)
	if err != nil || len(list.Msg.Rooms) != 1 {
		t.Fatal(list, err)
	}
	entry := list.Msg.Rooms[0]
	room := entry.Room
	site := &pb.Site{Id: room.SiteId, Name: "Корпус", Address: "ул. Учебная, 1", Revision: 1, Floors: &pb.SiteFloors{Numbers: []int32{2}}}
	if _, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: site})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("removed a floor used by an imported room", err)
	}
	room.Profile = &pb.RoomProfile{AreaM2: new(17.5)}
	save := &pb.RoomSaveRequest{Room: room, ExpectedRevision: entry.Revision,
		Placement: &pb.RoomPlacement{SiteId: room.SiteId, Floor: room.Floor, RoomNumber: room.RoomNumber}}
	save.Placement.Floor = new(int32(2))
	if _, err := s.RoomProfileSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("moved an imported room to an unknown floor", err)
	}
	save.Placement.Floor = room.Floor
	updated, err := s.RoomProfileSave(ctx, connect.NewRequest(save))
	if err != nil || !proto.Equal(updated.Msg.Room, room) {
		t.Fatal(updated, err)
	}
	save.ExpectedRevision = updated.Msg.Revision
	save.RequireActiveTeaching = true
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	save.RequireActiveTeaching = false
	room.Purpose = pb.RoomPurpose_ROOM_PURPOSE_TEACHING
	confirmed, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil || !proto.Equal(confirmed.Msg.Room, room) {
		t.Fatal(confirmed, err)
	}
	save.ExpectedRevision = confirmed.Msg.Revision
	room.Purpose = pb.RoomPurpose_ROOM_PURPOSE_UNSPECIFIED
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	list, err = s.RoomFetch(ctx, filter)
	if err != nil || len(list.Msg.Rooms) != 0 {
		t.Fatal(list, err)
	}
}

func roomDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, migrations := roomDatabase(t)
	if _, err := migrations.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return db
}

func roomDatabase(t *testing.T) (*gorm.DB, *goose.Provider) {
	t.Helper()
	dsn := os.Getenv("FACILITIES_TEST_DSN")
	if dsn == "" {
		t.Skip("FACILITIES_TEST_DSN not set")
	}
	open := func(dsn string) *gorm.DB {
		db, err := gorm.Open(postgres.Open(dsn))
		if err != nil {
			t.Fatal(err)
		}
		pool, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { pool.Close() })
		return db
	}
	admin := open(dsn)
	schema := "rooms_test_" + strings.ToLower(rand.Text())
	if err := admin.Exec("CREATE SCHEMA " + schema).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := admin.Exec("DROP SCHEMA " + schema + " CASCADE").Error; err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	db := open(u.String())
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	files, err := fs.Sub(facilities.MigrationsFS, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	migrations, err := goose.NewProvider(goose.DialectPostgres, pool, files)
	if err != nil {
		t.Fatal(err)
	}
	return db, migrations
}

func request[T any](msg *T, token string) *connect.Request[T] {
	r := connect.NewRequest(msg)
	r.Header().Set("Authorization", "Bearer "+token)
	return r
}

func TestRoomProfileFromVersion(t *testing.T) {
	v := version{Details: `{"profile":{"areaM2":23.5,"responsibleDepartmentId":1,"responsibleContact":"ИТ","bookable":false}}`}
	record, err := v.record()
	if err != nil {
		t.Fatal(err)
	}
	profile := record.Room.Profile
	if profile.GetAreaM2() != 23.5 || profile.GetResponsibleDepartmentId() != 1 ||
		profile.GetResponsibleContact() != "ИТ" || profile.Bookable == nil || *profile.Bookable {
		t.Fatal(profile)
	}
}

func TestRoomProfile(t *testing.T) {
	s := New(roomDB(t))
	profile := &pb.RoomProfile{
		AreaM2: new(23.5), Bookable: new(false),
		ResponsibleDepartmentId: new(int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_IT)),
		ResponsibleContact:      "  ИТ-отдел, доб. 123  ",
	}
	room := &pb.Room{Id: "office", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING, Profile: profile}
	save := &pb.RoomSaveRequest{Room: room}
	created, err := s.RoomProfileSave(t.Context(), connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	save.ExpectedRevision = created.Msg.Revision
	room.Profile = nil
	room.Name = "Новый кабинет"
	updated, err := s.RoomSave(t.Context(), connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	profile.ResponsibleContact = "ИТ-отдел, доб. 123"
	if !proto.Equal(updated.Msg.Room.Profile, profile) {
		t.Fatal(updated.Msg.Room.Profile)
	}
	save.ExpectedRevision = updated.Msg.Revision
	room.Profile = &pb.RoomProfile{}
	cleared, err := s.RoomProfileSave(t.Context(), connect.NewRequest(save))
	if err != nil || !proto.Equal(cleared.Msg.Room.Profile, room.Profile) {
		t.Fatal(cleared, err)
	}
}

func TestPreviousServiceCanReadAndUpdateProfiledRoom(t *testing.T) {
	db := roomDB(t)
	s := New(db)
	ctx := t.Context()
	room := &pb.Room{Id: "office", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING,
		Profile: &pb.RoomProfile{AreaM2: new(23.5), Bookable: new(false)}}
	if _, err := s.RoomProfileSave(ctx, connect.NewRequest(&pb.RoomSaveRequest{Room: room})); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO room_versions (room_id, details, archived)
		SELECT room_id, details, true FROM current_rooms WHERE room_id = 'office'`).Error; err != nil {
		t.Fatal(err)
	}
	var incompatible int64
	if err := db.Table("room_versions").Where("details->'profile' IS NOT NULL").Count(&incompatible).Error; err != nil || incompatible != 0 {
		t.Fatal(incompatible, err)
	}
	current, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: room.Id}))
	if err != nil || !current.Msg.Archived || !proto.Equal(current.Msg.Room.Profile, room.Profile) {
		t.Fatal(current, err)
	}
	history, err := s.RoomChangesFetch(ctx, connect.NewRequest(&pb.RoomChangesFetchRequest{RoomId: room.Id}))
	if err != nil || len(history.Msg.Changes) != 2 {
		t.Fatal(history, err)
	}
	for _, change := range history.Msg.Changes {
		if !proto.Equal(change.Room.Profile, room.Profile) {
			t.Fatal(change)
		}
	}
}

func TestRoomLifecycle(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL)
	ctx := t.Context()
	room := &pb.Room{Id: "external", Name: "Клиника", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL}
	save := &pb.RoomSaveRequest{Room: room}
	if _, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{}, "")); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatal(err)
	}
	if _, err := c.RoomSave(ctx, request(save, "read")); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	created, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil {
		t.Fatal(err)
	}
	if created.Msg.Room.Capacity != nil || created.Msg.ChangedAt == "" {
		t.Fatal(created.Msg)
	}
	save.ExpectedRevision = created.Msg.Revision
	room.Capacity = new(int32(36))
	room.Closures = []*pb.Closure{{DateFrom: "2026-11-02", DateTo: "2026-11-05", Reason: "Ремонт"}}
	updated, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal(err)
	}
	other := &pb.Room{Id: "office", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY}
	if _, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: other}, "write")); err != nil {
		t.Fatal(err)
	}
	first, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{Limit: 1}, "read"))
	if err != nil || len(first.Msg.Rooms) != 1 || first.Msg.NextAfterId != "external" {
		t.Fatalf("first page %v %v", first, err)
	}
	second, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{AfterId: first.Msg.NextAfterId}, "read"))
	if err != nil || len(second.Msg.Rooms) != 1 || second.Msg.Rooms[0].Room.Id != "office" {
		t.Fatalf("second page %v %v", second, err)
	}
	ar, err := c.RoomArchive(ctx, request(&pb.RoomArchiveRequest{Id: room.Id, ExpectedRevision: updated.Msg.Revision, Archived: true}, "write"))
	if err != nil {
		t.Fatal(err)
	}
	for _, active := range []bool{false, true} {
		list, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{Purpose: room.Purpose, Ownership: room.Ownership, Archived: &active}, "read"))
		if err != nil || active != (len(list.Msg.Rooms) == 1) {
			t.Fatalf("archived %v: %v %v", active, list, err)
		}
	}
	restored, err := c.RoomArchive(ctx, request(&pb.RoomArchiveRequest{Id: room.Id, ExpectedRevision: ar.Msg.Revision}, "write"))
	if err != nil || restored.Msg.Archived || restored.Msg.Room.GetCapacity() != 36 {
		t.Fatal(restored, err)
	}
	history, err := c.RoomChangesFetch(ctx, request(&pb.RoomChangesFetchRequest{RoomId: room.Id, AfterRevision: created.Msg.Revision}, "read"))
	if err != nil || len(history.Msg.Changes) != 3 || !history.Msg.Changes[1].Archived {
		t.Fatal(history, err)
	}
}

func TestRoomDescription(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	const description = "Вход со двора.\nДоступен пандус."
	room := &pb.Room{
		Id: "office", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING,
		Description: new("  " + description + "\n"),
	}
	save := &pb.RoomSaveRequest{Room: room}
	created, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || created.Msg.Room.GetDescription() != description {
		t.Fatal(created, err)
	}
	list, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{}, "read"))
	if err != nil || len(list.Msg.Rooms) != 1 || list.Msg.Rooms[0].Room.GetDescription() != description {
		t.Fatal(list, err)
	}
	room.Name, room.Description = "Кабинет 2", nil
	save.ExpectedRevision = created.Msg.Revision
	updated, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || updated.Msg.Room.Name != room.Name || updated.Msg.Room.GetDescription() != description {
		t.Fatal(updated, err)
	}
	room.Description = new("")
	save.ExpectedRevision = updated.Msg.Revision
	cleared, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || cleared.Msg.Revision <= updated.Msg.Revision || cleared.Msg.Room.GetDescription() != "" {
		t.Fatal(cleared, err)
	}
	current, err := c.RoomByID(ctx, request(&pb.RoomByIDRequest{Id: room.Id}, "read"))
	if err != nil || current.Msg.Room.GetDescription() != "" {
		t.Fatal(current, err)
	}
	history, err := c.RoomChangesFetch(ctx, request(&pb.RoomChangesFetchRequest{RoomId: room.Id}, "read"))
	if err != nil || len(history.Msg.Changes) != 3 || history.Msg.Changes[0].Room.GetDescription() != description {
		t.Fatal(history, err)
	}
}

func TestRoomTypes(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	catalog, err := c.RoomTypeFetch(ctx, request(&pb.RoomTypeFetchRequest{}, "read"))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range catalog.Msg.Types {
		names = append(names, entry.Code+"="+entry.Name)
	}
	want := []string{
		"classroom=Аудитория",
		"common_area=Общая зона",
		"laboratory=Лаборатория",
		"office=Кабинет",
		"restroom=Санузел",
		"technical=Техническое помещение",
		"warehouse=Склад",
	}
	if !slices.Equal(names, want) {
		t.Fatalf("room types = %v, want %v", names, want)
	}

	teaching := pb.RoomPurpose_ROOM_PURPOSE_TEACHING
	room := &pb.Room{Id: "lab-1", Name: "Учебная лаборатория", Purpose: teaching}
	save := &pb.RoomSaveRequest{Room: room}
	legacy, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || legacy.Msg.Room.TypeCode != nil {
		t.Fatal(legacy, err)
	}
	save.ExpectedRevision = legacy.Msg.Revision
	room.TypeCode = new("unknown")
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	room.TypeCode = new("laboratory")
	assigned, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || assigned.Msg.Room.GetTypeCode() != "laboratory" || assigned.Msg.Room.Purpose != teaching {
		t.Fatal(assigned, err)
	}
	room.TypeCode = nil
	room.Name = "Лаборатория № 1"
	save.ExpectedRevision = assigned.Msg.Revision
	updated, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || updated.Msg.Room.GetTypeCode() != "laboratory" || updated.Msg.Room.Name != room.Name {
		t.Fatal(updated, err)
	}

	nonTeaching := &pb.Room{Id: "lab-2", Name: "Лаборатория № 2", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING, TypeCode: new("laboratory")}
	if _, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: nonTeaching}, "write")); err != nil {
		t.Fatal(err)
	}
	filter := &pb.RoomFetchRequest{TypeCode: "laboratory"}
	list, err := c.RoomFetch(ctx, request(filter, "read"))
	if err != nil || len(list.Msg.Rooms) != 2 {
		t.Fatal(list, err)
	}
	filter.Purpose = teaching
	list, err = c.RoomFetch(ctx, request(filter, "read"))
	if err != nil || len(list.Msg.Rooms) != 1 || list.Msg.Rooms[0].Room.Id != room.Id {
		t.Fatal(list, err)
	}

	room.TypeCode = new("")
	save.ExpectedRevision = updated.Msg.Revision
	cleared, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || cleared.Msg.Room.GetTypeCode() != "" || cleared.Msg.Room.Purpose != teaching {
		t.Fatal(cleared, err)
	}
	list, err = c.RoomFetch(ctx, request(filter, "read"))
	if err != nil || len(list.Msg.Rooms) != 0 {
		t.Fatal(list, err)
	}

	for _, code := range []string{"common_area", "warehouse"} {
		t.Run(code, func(t *testing.T) {
			room := &pb.Room{Id: code, Name: code, Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING, TypeCode: new(code)}
			saved, err := c.RoomSave(t.Context(), request(&pb.RoomSaveRequest{Room: room}, "write"))
			if err != nil || saved.Msg.Room.GetTypeCode() != code {
				t.Fatal(saved, err)
			}
			found, err := c.RoomFetch(t.Context(), request(&pb.RoomFetchRequest{TypeCode: code}, "read"))
			if err != nil || len(found.Msg.Rooms) != 1 || found.Msg.Rooms[0].Room.Id != room.Id {
				t.Fatal(found, err)
			}
		})
	}
}

func TestRoomPlacementAndEquipment(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	site := &pb.Site{Id: "building-1", Name: "Корпус № 1", Address: "Владивосток, ул. Учебная, 1", Floors: &pb.SiteFloors{Numbers: []int32{0}}}
	if _, err := c.SiteSave(ctx, request(&pb.SiteSaveRequest{Site: site}, "write")); err != nil {
		t.Fatal(err)
	}
	equipment := &pb.RoomEquipmentSaveRequest{Name: "Электронное пианино"}
	if _, err := c.RoomEquipmentSave(ctx, request(equipment, "read")); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	if _, err := c.RoomEquipmentSave(ctx, request(equipment, "write")); err != nil {
		t.Fatal(err)
	}
	room := &pb.Room{Id: "room", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING,
		Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY, Capacity: new(int32(24)), OpensAt: new(int32(0)), ClosesAt: new(int32(1440))}
	save := &pb.RoomSaveRequest{Room: room, Placement: &pb.RoomPlacement{Floor: new(int32(0)), RoomNumber: " 014А "},
		Equipment: &pb.RoomEquipmentSelection{Names: []string{equipment.Name}}}
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("room without a site or address: %v", err)
	}
	save.Placement.SiteId = "unknown"
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("unknown site: %v", err)
	}
	save.Placement.SiteId = site.Id
	save.Equipment.Names = []string{"unknown equipment"}
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("unknown equipment: %v", err)
	}
	save.Equipment.Names = []string{equipment.Name}
	created, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || created.Msg.Room.SiteId != site.Id || created.Msg.Room.Floor == nil || created.Msg.Room.GetFloor() != 0 ||
		created.Msg.Room.RoomNumber != "014А" || created.Msg.Room.GetCapacity() != 24 || !slices.Equal(created.Msg.Room.Equipment, save.Equipment.Names) ||
		created.Msg.Room.OpensAt == nil || created.Msg.Room.GetOpensAt() != 0 || created.Msg.Room.GetClosesAt() != 1440 {
		t.Fatal(created, err)
	}
	list, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{SiteId: &site.Id, Floor: new(int32(0))}, "read"))
	if err != nil || len(list.Msg.Rooms) != 1 || list.Msg.Rooms[0].Room.Id != room.Id {
		t.Fatal(list, err)
	}
	room.SiteId, room.Location = site.Id, site.Address
	room.Equipment = []string{"Старинный проигрыватель"}
	legacy, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: room, ExpectedRevision: created.Msg.Revision}, "write"))
	if err != nil || legacy.Msg.Room.Floor == nil || legacy.Msg.Room.RoomNumber != "014А" {
		t.Fatal(legacy, err)
	}
	catalog, err := c.RoomEquipmentFetch(ctx, request(&pb.RoomEquipmentFetchRequest{}, "read"))
	if err != nil || !slices.Contains(catalog.Msg.Names, room.Equipment[0]) || !slices.Contains(catalog.Msg.Names, equipment.Name) {
		t.Fatal(catalog, err)
	}
	save.ExpectedRevision = legacy.Msg.Revision
	linked, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || linked.Msg.Room.SiteId != site.Id || linked.Msg.Room.Location != "" {
		t.Fatal(linked, err)
	}
	room.Purpose = pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING
	room.OpensAt, room.ClosesAt = nil, nil
	address := "Владивосток, ул. Учебная, 12"
	save.Placement = &pb.RoomPlacement{Address: address, Floor: new(int32(-1)), RoomNumber: "Б-2"}
	save.Equipment.Names = nil
	save.ExpectedRevision = linked.Msg.Revision
	updated, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil || updated.Msg.Room.SiteId != "" || updated.Msg.Room.Location != address || updated.Msg.Room.GetFloor() != -1 ||
		updated.Msg.Room.Capacity != nil || len(updated.Msg.Room.Equipment) != 0 || updated.Msg.Room.OpensAt != nil || updated.Msg.Room.ClosesAt != nil {
		t.Fatal(updated, err)
	}
	list, err = c.RoomFetch(ctx, request(&pb.RoomFetchRequest{SiteId: new(""), Floor: new(int32(-1))}, "read"))
	if err != nil || len(list.Msg.Rooms) != 1 || list.Msg.Rooms[0].Room.Location != address || list.Msg.Rooms[0].Room.Capacity != nil {
		t.Fatal(list, err)
	}
}

func TestUniversityOwnershipChecksPreservedFloor(t *testing.T) {
	s := New(roomDB(t))
	site := &pb.Site{Id: "building", Name: "Корпус", Address: "Учебная, 1", Floors: &pb.SiteFloors{Numbers: []int32{2}}}
	if _, err := s.SiteSave(t.Context(), connect.NewRequest(&pb.SiteSaveRequest{Site: site})); err != nil {
		t.Fatal(err)
	}
	room := &pb.Room{Id: "external", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL}
	placement := &pb.RoomPlacement{SiteId: site.Id, Floor: new(int32(1))}
	saved, err := s.RoomSave(t.Context(), connect.NewRequest(&pb.RoomSaveRequest{Room: room, Placement: placement}))
	if err != nil {
		t.Fatal(err)
	}
	saved.Msg.Room.Ownership = pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY
	update := &pb.RoomSaveRequest{Room: saved.Msg.Room, ExpectedRevision: saved.Msg.Revision}
	if _, err := s.RoomSave(t.Context(), connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
}

func TestSiteFloors(t *testing.T) {
	s := New(roomDB(t))
	ctx := t.Context()
	building := &pb.Site{Id: "building", Name: "Корпус", Address: "Учебная, 1", Floors: &pb.SiteFloors{Numbers: []int32{2, -1, 0, 2}}}
	saveSite := func(site *pb.Site) (*connect.Response[pb.SiteSaveResponse], error) {
		return s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: site}))
	}
	saved, err := saveSite(building)
	if err != nil || !slices.Equal(saved.Msg.Site.GetFloors().GetNumbers(), []int32{-1, 0, 2}) {
		t.Fatal(saved, err)
	}
	building.Revision, building.Name, building.Floors = saved.Msg.Site.Revision, "Учебный корпус", nil
	saved, err = saveSite(building)
	if err != nil || saved.Msg.Site.Name != building.Name || !slices.Equal(saved.Msg.Site.GetFloors().GetNumbers(), []int32{-1, 0, 2}) {
		t.Fatal(saved, err)
	}
	room := &pb.Room{Id: "room", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY}
	placement := &pb.RoomPlacement{SiteId: building.Id, Floor: new(int32(1))}
	save := &pb.RoomSaveRequest{Room: room, Placement: placement}
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	placement.Floor = new(int32(0))
	created, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil || created.Msg.Room.Floor == nil || created.Msg.Room.GetFloor() != 0 {
		t.Fatal(created, err)
	}
	building.Revision, building.Floors = saved.Msg.Site.Revision, &pb.SiteFloors{Numbers: []int32{-1, 2}}
	if _, err := saveSite(building); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	filters := &pb.RoomFetchRequest{SiteId: &building.Id, Floor: placement.Floor, IncludeAvailableFloors: true}
	list, err := s.RoomFetch(ctx, connect.NewRequest(filters))
	if err != nil || len(list.Msg.Rooms) != 1 || !slices.Equal(list.Msg.AvailableFloors, []int32{0}) {
		t.Fatal(list, err)
	}
	building.Clinical = true
	if _, err := saveSite(building); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	building.Floors = nil
	clinical, err := saveSite(building)
	if err != nil || clinical.Msg.Site.Floors != nil {
		t.Fatal(clinical, err)
	}
	current, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: room.Id}))
	if err != nil || current.Msg.Room.Floor != nil {
		t.Fatal(current, err)
	}
	list, err = s.RoomFetch(ctx, connect.NewRequest(filters))
	if err != nil || len(list.Msg.Rooms) != 0 || len(list.Msg.AvailableFloors) != 0 {
		t.Fatal(list, err)
	}
	save.ExpectedRevision = created.Msg.Revision
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	placement.Floor = nil
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); err != nil {
		t.Fatal(err)
	}
}

func TestRoomPlacementRequiresUniqueNumberWithinLocation(t *testing.T) {
	db := roomDB(t)
	s := New(db)
	ctx := t.Context()
	for _, site := range []*pb.Site{
		{Id: "building-one", Name: "Первый корпус", Address: "Учебная, 1"},
		{Id: "building-two", Name: "Второй корпус", Address: "Учебная, 2"},
	} {
		if _, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: site})); err != nil {
			t.Fatal(err)
		}
	}
	save := func(id string, placement *pb.RoomPlacement, revision int64) (*connect.Response[pb.RoomRecord], error) {
		return s.RoomSave(ctx, connect.NewRequest(&pb.RoomSaveRequest{
			Room:      &pb.Room{Id: id, Name: "Аудитория", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING},
			Placement: placement, ExpectedRevision: revision,
		}))
	}
	first := &pb.RoomPlacement{SiteId: "building-one", RoomNumber: "201А"}
	created, err := save("first", first, 0)
	if err != nil {
		t.Fatal(err)
	}
	second := &pb.RoomPlacement{SiteId: "building-two", RoomNumber: "201а"}
	if _, err := save("second", second, 0); err != nil {
		t.Fatalf("same room number in another building: %v", err)
	}
	if _, err := save("first-conflict", &pb.RoomPlacement{SiteId: first.SiteId, RoomNumber: " № 201а\u00a0"}, 0); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("same room number in the same building: %v", err)
	}
	if _, err := save("first", second, created.Msg.Revision); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("move to an occupied number: %v", err)
	}
	archived, err := s.RoomArchive(ctx, connect.NewRequest(&pb.RoomArchiveRequest{Id: "first", ExpectedRevision: created.Msg.Revision, Archived: true}))
	if err != nil || !archived.Msg.Archived {
		t.Fatal(archived, err)
	}
	if _, err := save("replacement", first, 0); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("archived room retains its identity: %v", err)
	}

	standalone := &pb.RoomPlacement{Address: "Ул. Учебная,  18", RoomNumber: "Б-2"}
	if _, err := save("standalone", standalone, 0); err != nil {
		t.Fatal(err)
	}
	standaloneDuplicate := &pb.RoomPlacement{Address: "ул. учебная,\u00a018", RoomNumber: "б-2"}
	if _, err := save("standalone-conflict", standaloneDuplicate, 0); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("same room number and normalized stand-alone address: %v", err)
	}
	if _, err := save("other-address", &pb.RoomPlacement{Address: "Ул. Учебная, 19", RoomNumber: "б-2"}, 0); err != nil {
		t.Fatal(err)
	}

	details := `{"id":"legacy-duplicate","name":"Старый дубль","purpose":"ROOM_PURPOSE_TEACHING","siteId":"building-one","roomNumber":"201А"}`
	if err := db.Exec("INSERT INTO room_versions (room_id, details, archived) VALUES ('legacy-duplicate', ?::jsonb, false)", details).Error; err != nil {
		t.Fatal(err)
	}
	legacy, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: "legacy-duplicate"}))
	if err != nil {
		t.Fatal(err)
	}
	updated, err := save("legacy-duplicate", first, legacy.Msg.Revision)
	if err != nil || updated.Msg.Room.Name != "Аудитория" {
		t.Fatal(updated, err)
	}

	placement := &pb.RoomPlacement{SiteId: first.SiteId, RoomNumber: "301"}
	saveErrors := make(chan error, 2)
	for _, id := range []string{"concurrent-one", "concurrent-two"} {
		go func() {
			_, err := save(id, placement, 0)
			saveErrors <- err
		}()
	}
	firstErr, secondErr := <-saveErrors, <-saveErrors
	if firstErr == nil {
		firstErr, secondErr = secondErr, firstErr
	}
	if connect.CodeOf(firstErr) != connect.CodeAlreadyExists || secondErr != nil {
		t.Fatalf("one concurrent creation succeeds: %v, %v", firstErr, secondErr)
	}
}

func TestEditLegacyRoom(t *testing.T) {
	db := roomDB(t)
	details := `{"id":"legacy","name":"Старая аудитория","purpose":"ROOM_PURPOSE_TEACHING","siteId":"missing","location":"Старый адрес","equipment":["Проектор","Проектор"," "]}`
	if err := db.Exec("INSERT INTO room_versions (room_id, details, archived) VALUES ('legacy', ?::jsonb, false)", details).Error; err != nil {
		t.Fatal(err)
	}
	s := New(db)
	ctx := t.Context()
	current, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: "legacy"}))
	if err != nil {
		t.Fatal(err)
	}
	room := current.Msg.Room
	if !slices.Equal(room.Equipment, []string{"Проектор"}) {
		t.Fatal(room.Equipment)
	}
	room.Name = "Новое название"
	saved, err := s.RoomSave(ctx, connect.NewRequest(&pb.RoomSaveRequest{
		Room: room, ExpectedRevision: current.Msg.Revision, Placement: &pb.RoomPlacement{SiteId: room.SiteId},
		Equipment: &pb.RoomEquipmentSelection{Names: room.Equipment},
	}))
	if err != nil || saved.Msg.Room.Name != room.Name || saved.Msg.Room.GetLocation() != "Старый адрес" {
		t.Fatal(saved, err)
	}
}

func TestRoomEquipmentDelete(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL)
	ctx := t.Context()
	name := "Проектор"
	remove := &pb.RoomEquipmentDeleteRequest{Name: name}
	if _, err := c.RoomEquipmentDelete(ctx, request(remove, "read")); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	save := &pb.RoomSaveRequest{
		Room:      &pb.Room{Id: "room-with-projector", Name: "Аудитория", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING},
		Placement: &pb.RoomPlacement{Address: "Учебная, 1"},
		Equipment: &pb.RoomEquipmentSelection{Names: []string{name}},
	}
	created, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.RoomEquipmentDelete(ctx, request(remove, "write")); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	archived, err := c.RoomArchive(ctx, request(&pb.RoomArchiveRequest{Id: save.Room.Id, ExpectedRevision: created.Msg.Revision, Archived: true}, "write"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.RoomEquipmentDelete(ctx, request(remove, "write")); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	save.ExpectedRevision = archived.Msg.Revision
	save.Equipment.Names = nil
	cleared, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := c.RoomEquipmentDelete(ctx, request(remove, "write")); err != nil {
			t.Fatal(err)
		}
	}
	catalog, err := c.RoomEquipmentFetch(ctx, request(&pb.RoomEquipmentFetchRequest{}, "read"))
	if err != nil || slices.Contains(catalog.Msg.Names, name) {
		t.Fatal(catalog, err)
	}
	save.ExpectedRevision = cleared.Msg.Revision
	save.Equipment.Names = []string{name}
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
}

func TestRoomDepartments(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL)
	ctx := t.Context()
	department := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII)
	other := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_DERMATOVENEROLOGII)
	room := &pb.Room{Id: "room", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING}
	if _, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: room, DepartmentId: new(int32(-1))}, "write")); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	if _, err := c.RoomByID(ctx, request(&pb.RoomByIDRequest{Id: room.Id}, "read")); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("failed assignment committed a room: %v", err)
	}
	created, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: room, DepartmentId: &department}, "write"))
	if err != nil || !slices.Equal(created.Msg.Room.GetDepartments().GetIds(), []int32{department}) {
		t.Fatal(created, err)
	}
	room.Name = "Новое название"
	updated, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: room, ExpectedRevision: created.Msg.Revision}, "write"))
	if err != nil || !slices.Equal(updated.Msg.Room.GetDepartments().GetIds(), []int32{department}) {
		t.Fatal(updated, err)
	}
	if _, err := c.RoomDepartmentSave(ctx, request(&pb.RoomDepartmentSaveRequest{RoomId: room.Id, DepartmentId: other}, "write")); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("stale assignment: %v", err)
	}
	reassigned, err := c.RoomDepartmentSave(ctx, request(&pb.RoomDepartmentSaveRequest{RoomId: room.Id, DepartmentId: other, ExpectedDepartmentIds: []int32{department}}, "write"))
	if err != nil || !slices.Equal(reassigned.Msg.Record.Room.GetDepartments().GetIds(), []int32{other}) {
		t.Fatal(reassigned, err)
	}
	cleared, err := c.RoomDepartmentSave(ctx, request(&pb.RoomDepartmentSaveRequest{RoomId: room.Id, ExpectedDepartmentIds: []int32{other}}, "write"))
	if err != nil || cleared.Msg.Record.Room.Departments == nil || len(cleared.Msg.Record.Room.Departments.Ids) != 0 {
		t.Fatal(cleared, err)
	}
	legacy := &pb.DirectoryImportRequest{RoomDepartments: []*pb.LegacyRoomDepartments{{RoomId: room.Id, DepartmentIds: []int32{department, other}}}}
	if _, err := c.DirectoryImport(ctx, request(legacy, "read")); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	if _, err := c.DirectoryImport(ctx, request(legacy, "write")); err != nil {
		t.Fatal(err)
	}
	afterImport, err := c.RoomByID(ctx, request(&pb.RoomByIDRequest{Id: room.Id}, "read"))
	if err != nil || afterImport.Msg.Revision != cleared.Msg.Record.Revision || len(afterImport.Msg.Room.GetDepartments().GetIds()) != 0 {
		t.Fatal(afterImport, err)
	}
}

func TestRoomImportRechecksRevisionAndActiveTeaching(t *testing.T) {
	s := New(roomDB(t))
	ctx := t.Context()
	for _, id := range []string{"original", "other"} {
		if _, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{
			Site: &pb.Site{Id: id, Name: id, Address: id},
		})); err != nil {
			t.Fatal(err)
		}
	}
	room := &pb.Room{Id: "room", Name: "Аудитория", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING}
	save := &pb.RoomSaveRequest{Room: room, Placement: &pb.RoomPlacement{SiteId: "original"}, RequireActiveTeaching: true}
	created, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	save.ExpectedRevision = created.Msg.Revision
	save.Placement.SiteId = "other"
	moved, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	department := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII)
	assign := &pb.RoomDepartmentSaveRequest{
		RoomId: room.Id, DepartmentId: department, ExpectedRevision: &created.Msg.Revision, RequireActiveTeaching: true,
	}
	if _, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign)); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("moved room still accepted the preview revision: %v", err)
	}
	assign.ExpectedRevision = &moved.Msg.Revision
	assigned, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign))
	if err != nil || !slices.Equal(assigned.Msg.Record.Room.GetDepartments().GetIds(), []int32{department}) {
		t.Fatal(assigned, err)
	}
	save.ExpectedRevision = assigned.Msg.Record.Revision
	room.Purpose = pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("import changed a room to non-teaching: %v", err)
	}
	save.RequireActiveTeaching = false
	nonTeaching, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	assign.ExpectedRevision, assign.ExpectedDepartmentIds = &assigned.Msg.Record.Revision, []int32{department}
	if _, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign)); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("room purpose changed after preview: %v", err)
	}
	assign.ExpectedRevision = &nonTeaching.Msg.Revision
	if _, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("non-teaching room accepted: %v", err)
	}
	save.ExpectedRevision = nonTeaching.Msg.Revision
	room.Purpose = pb.RoomPurpose_ROOM_PURPOSE_TEACHING
	teaching, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SiteArchive(ctx, connect.NewRequest(&pb.SiteArchiveRequest{Id: "other", ExpectedRevision: 1, Archived: true})); err != nil {
		t.Fatal(err)
	}
	assign.ExpectedRevision = &teaching.Msg.Revision
	if _, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("room in an archived building accepted: %v", err)
	}
	save.ExpectedRevision, save.RequireActiveTeaching = teaching.Msg.Revision, true
	save.Placement.RoomNumber = "201"
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("room update in an archived building accepted: %v", err)
	}
	save.ExpectedRevision = 0
	room.Id = "standalone"
	save.Placement = &pb.RoomPlacement{Address: "Учебная, 1", RoomNumber: "201"}
	standalone, err := s.RoomSave(ctx, connect.NewRequest(save))
	if err != nil {
		t.Fatal(err)
	}
	archived, err := s.RoomArchive(ctx, connect.NewRequest(&pb.RoomArchiveRequest{Id: room.Id, ExpectedRevision: standalone.Msg.Revision, Archived: true}))
	if err != nil {
		t.Fatal(err)
	}
	assign.RoomId, assign.ExpectedRevision, assign.ExpectedDepartmentIds = room.Id, &archived.Msg.Revision, nil
	if _, err := s.RoomDepartmentSave(ctx, connect.NewRequest(assign)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("archived room accepted: %v", err)
	}
}

func TestSiteCatalogRevision(t *testing.T) {
	s := New(roomDB(t))
	ctx := t.Context()
	fetch := func(revision int64, after string) *pb.SiteFetchResponse {
		t.Helper()
		page, err := s.SiteFetch(ctx, connect.NewRequest(&pb.SiteFetchRequest{KnownCatalogRevision: revision, AfterId: after, Limit: 1}))
		if err != nil {
			t.Fatal(err)
		}
		return page.Msg
	}
	initial := fetch(0, "").CatalogRevision
	if initial == 0 {
		t.Fatal("empty directory requires a revision")
	}
	sites := []*pb.Site{{Id: "a", Name: "A", Address: "A"}, {Id: "b", Name: "B", Address: "B"}}
	if _, err := s.DirectoryImport(ctx, connect.NewRequest(&pb.DirectoryImportRequest{Sites: sites})); err != nil {
		t.Fatal(err)
	}
	first := fetch(initial, "")
	if first.CatalogRevision <= initial || len(first.Sites) != 1 || first.NextAfterId != "a" {
		t.Fatal(first)
	}
	next := fetch(first.CatalogRevision, first.NextAfterId)
	if len(next.Sites) != 1 || next.Sites[0].Id != "b" || next.NextAfterId != "" {
		t.Fatal(next)
	}
	if _, err := s.DirectoryImport(ctx, connect.NewRequest(&pb.DirectoryImportRequest{Sites: sites})); err != nil {
		t.Fatal(err)
	}
	if unchanged := fetch(first.CatalogRevision, ""); len(unchanged.Sites) != 0 || unchanged.CatalogRevision != first.CatalogRevision {
		t.Fatal(unchanged)
	}
	first.Sites[0].Address = "new address"
	if _, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: first.Sites[0]})); err != nil {
		t.Fatal(err)
	}
	if updated := fetch(first.CatalogRevision, ""); updated.CatalogRevision <= first.CatalogRevision || len(updated.Sites) != 1 || updated.Sites[0].Address != "new address" {
		t.Fatal(updated)
	}
}

func TestRoomMultiFilters(t *testing.T) {
	db := roomDB(t)
	_, handler := api.NewRoomServiceHandler(New(db), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	for _, id := range []string{"east", "west", "south"} {
		site := &pb.Site{Id: id, Name: id, Address: id, Floors: &pb.SiteFloors{Numbers: []int32{-1, 0, 2}}}
		if _, err := c.SiteSave(ctx, request(&pb.SiteSaveRequest{Site: site}, "write")); err != nil {
			t.Fatal(err)
		}
	}
	teaching := pb.RoomPurpose_ROOM_PURPOSE_TEACHING
	nonTeaching := pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING
	university := pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY
	external := pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL
	for _, entry := range []struct {
		id, category, site string
		floor              int32
		purpose            pb.RoomPurpose
		ownership          pb.RoomOwnership
	}{
		{"a", "laboratory", "east", 0, teaching, university},
		{"b", "office", "west", -1, nonTeaching, external},
		{"c", "laboratory", "west", 0, teaching, pb.RoomOwnership_ROOM_OWNERSHIP_UNSPECIFIED},
		{"d", "office", "west", 2, teaching, university},
		{"e", "office", "south", -1, nonTeaching, external},
		{"f", "", "", 0, nonTeaching, university},
	} {
		room := &pb.Room{Id: entry.id, Name: entry.id, TypeCode: &entry.category, Purpose: entry.purpose, Ownership: entry.ownership}
		placement := &pb.RoomPlacement{SiteId: entry.site, Floor: &entry.floor}
		if entry.site == "" {
			placement.Address = "Отдельный адрес"
		}
		if _, err := c.RoomSave(ctx, request(&pb.RoomSaveRequest{Room: room, Placement: placement}, "write")); err != nil {
			t.Fatal(err)
		}
	}
	var queries atomic.Int32
	if err := db.Callback().Query().Before("gorm:query").Register("test:room_fetch", func(*gorm.DB) { queries.Add(1) }); err != nil {
		t.Fatal(err)
	}
	all, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{Limit: 6, IncludeAvailableFloors: true}, "read"))
	if err != nil || len(all.Msg.Rooms) != 6 || !slices.Equal(all.Msg.AvailableFloors, []int32{-1, 0, 2}) || queries.Load() != 1 {
		t.Fatalf("complete page: %v, %v, %d queries", all, err, queries.Load())
	}
	for _, page := range []*pb.RoomFetchRequest{{Limit: 1}, {Floor: new(int32(0))}} {
		page.IncludeAvailableFloors = true
		got, err := c.RoomFetch(ctx, request(page, "read"))
		if err != nil || !slices.Equal(got.Msg.AvailableFloors, all.Msg.AvailableFloors) {
			t.Fatal("incomplete page narrowed the available floors", got, err)
		}
	}
	filter := &pb.RoomFetchRequest{
		Purposes: []pb.RoomPurpose{teaching, nonTeaching}, Ownerships: []pb.RoomOwnership{university, external},
		TypeCodes: []string{"laboratory", "office"}, SiteIds: []string{"east", "west"}, Floors: []int32{0, -1},
		TypeCode: "technical", Floor: new(int32(2)), Limit: 1, IncludeAvailableFloors: true,
	}
	first, err := c.RoomFetch(ctx, request(filter, "read"))
	if err != nil || len(first.Msg.Rooms) != 1 || first.Msg.Rooms[0].Room.Id != "a" || first.Msg.NextAfterId != "a" || !slices.Equal(first.Msg.AvailableFloors, []int32{-1, 0, 2}) {
		t.Fatal(first, err)
	}
	filter.AfterId = first.Msg.NextAfterId
	next, err := c.RoomFetch(ctx, request(filter, "read"))
	if err != nil || len(next.Msg.Rooms) != 1 || next.Msg.Rooms[0].Room.Id != "b" || next.Msg.NextAfterId != "" || len(next.Msg.AvailableFloors) != 0 {
		t.Fatal(next, err)
	}
	rooms, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{TypeCodes: []string{""}, SiteIds: []string{""}, RoomIds: []string{"a", "f"}}, "read"))
	if err != nil || len(rooms.Msg.Rooms) != 1 || rooms.Msg.Rooms[0].Room.Id != "f" {
		t.Fatal(rooms, err)
	}
	changes, err := c.RoomChangesFetch(ctx, request(&pb.RoomChangesFetchRequest{RoomIds: []string{"a", "f"}}, "read"))
	if err != nil || len(changes.Msg.Changes) != 2 || changes.Msg.Changes[0].Room.Id != "a" || changes.Msg.Changes[1].Room.Id != "f" {
		t.Fatal(changes, err)
	}
}

func TestSiteFloorsAfterMigration(t *testing.T) {
	ctx := t.Context()
	db, migrations := roomDatabase(t)
	if _, err := migrations.UpTo(ctx, 8); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO sites (id, name, address, clinical, floors)
		VALUES ('main', 'Корпус', 'Адрес', false, '[7]'), ('clinic', 'База', 'Адрес', true, '[]')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO room_versions (room_id, archived, details)
		VALUES ('a', false, '{"id":"a","siteId":"main","ownership":"ROOM_OWNERSHIP_UNIVERSITY","floor":0}'),
		       ('b', true, '{"id":"b","siteId":"main","ownership":"ROOM_OWNERSHIP_UNIVERSITY","floor":-1}'),
		       ('c', false, '{"id":"c","siteId":"clinic","ownership":"ROOM_OWNERSHIP_UNIVERSITY","floor":3}')`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	s := New(db)
	sites, err := s.SiteFetch(ctx, connect.NewRequest(&pb.SiteFetchRequest{}))
	if err != nil || len(sites.Msg.Sites) != 2 || sites.Msg.Sites[0].Floors != nil ||
		!slices.Equal(sites.Msg.Sites[1].GetFloors().GetNumbers(), []int32{-1, 0, 7}) {
		t.Fatal(sites, err)
	}
	site := sites.Msg.Sites[1]
	site.Name, site.Floors = "Новый корпус", nil
	updated, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: site}))
	if err != nil || !slices.Equal(updated.Msg.Site.GetFloors().GetNumbers(), []int32{-1, 0, 7}) {
		t.Fatal(updated, err)
	}
	site = updated.Msg.Site
	site.Floors.Numbers = []int32{0, 7}
	if _, err := s.SiteSave(ctx, connect.NewRequest(&pb.SiteSaveRequest{Site: site})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("removing an archived room's floor: %v", err)
	}
	record, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: "c"}))
	if err != nil || record.Msg.Room.Floor != nil {
		t.Fatal(record, err)
	}
	room := &pb.Room{Id: "new", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_UNIVERSITY}
	save := &pb.RoomSaveRequest{Room: room, Placement: &pb.RoomPlacement{SiteId: site.Id, Floor: new(int32(1))}}
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("assigning an unknown floor: %v", err)
	}
	save.Placement.Floor = new(int32(0))
	if _, err := s.RoomSave(ctx, connect.NewRequest(save)); err != nil {
		t.Fatal(err)
	}
}

func TestSiteArchive(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	site, err := c.SiteSave(ctx, request(&pb.SiteSaveRequest{Site: &pb.Site{Id: "east", Name: "Корпус", Address: "Адрес", Floors: &pb.SiteFloors{Numbers: []int32{0, 1}}}}, "write"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.SiteSave(ctx, request(&pb.SiteSaveRequest{Site: &pb.Site{Id: "west", Name: "Другой корпус", Address: "Другой адрес"}}, "write")); err != nil {
		t.Fatal(err)
	}
	before, err := c.SiteFetch(ctx, request(&pb.SiteFetchRequest{}, "read"))
	if err != nil {
		t.Fatal(err)
	}
	save := &pb.RoomSaveRequest{
		Room:      &pb.Room{Id: "existing", Name: "Кабинет", Purpose: pb.RoomPurpose_ROOM_PURPOSE_NON_TEACHING},
		Placement: &pb.RoomPlacement{SiteId: "east"},
	}
	created, err := c.RoomSave(ctx, request(save, "write"))
	if err != nil {
		t.Fatal(err)
	}
	archive := &pb.SiteArchiveRequest{Id: "east", ExpectedRevision: site.Msg.Site.Revision, Archived: true}
	if _, err := c.SiteArchive(ctx, request(archive, "read")); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatal(err)
	}
	archived, err := c.SiteArchive(ctx, request(archive, "write"))
	if err != nil || !archived.Msg.Archived || archived.Msg.Revision <= archive.ExpectedRevision || !slices.Equal(archived.Msg.GetFloors().GetNumbers(), []int32{0, 1}) {
		t.Fatal(archived, err)
	}
	if _, err := c.SiteArchive(ctx, request(archive, "write")); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal(err)
	}
	list, err := c.SiteFetch(ctx, request(&pb.SiteFetchRequest{KnownCatalogRevision: before.Msg.CatalogRevision}, "read"))
	if err != nil || list.Msg.CatalogRevision <= before.Msg.CatalogRevision || len(list.Msg.Sites) != 2 || !list.Msg.Sites[0].Archived {
		t.Fatal(list, err)
	}
	list, err = c.SiteFetch(ctx, request(&pb.SiteFetchRequest{SiteIds: []string{"east", "west"}, Archived: new(false)}, "read"))
	if err != nil || len(list.Msg.Sites) != 1 || list.Msg.Sites[0].Id != "west" {
		t.Fatal(list, err)
	}
	rooms, err := c.RoomFetch(ctx, request(&pb.RoomFetchRequest{SiteArchived: new(false)}, "read"))
	if err != nil || len(rooms.Msg.Rooms) != 0 {
		t.Fatal(rooms, err)
	}
	rooms, err = c.RoomFetch(ctx, request(&pb.RoomFetchRequest{SiteArchived: new(true)}, "read"))
	if err != nil || len(rooms.Msg.Rooms) != 1 || rooms.Msg.Rooms[0].Archived || rooms.Msg.Rooms[0].Revision != created.Msg.Revision {
		t.Fatal(rooms, err)
	}
	save.ExpectedRevision = created.Msg.Revision
	save.Room.Name = "Обновлённый кабинет"
	if _, err := c.RoomSave(ctx, request(save, "write")); err != nil {
		t.Fatal(err)
	}
	save.Room.Id, save.ExpectedRevision = "new", 0
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	save.Placement, save.Room.SiteId = nil, "east"
	if _, err := c.RoomSave(ctx, request(save, "write")); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal(err)
	}
	archived.Msg.Archived, archived.Msg.Address = false, "Новый адрес"
	updated, err := c.SiteSave(ctx, request(&pb.SiteSaveRequest{Site: archived.Msg}, "write"))
	if err != nil || !updated.Msg.Site.Archived || updated.Msg.Site.Address != "Новый адрес" {
		t.Fatal(updated, err)
	}
	archive.ExpectedRevision, archive.Archived = updated.Msg.Site.Revision, false
	restored, err := c.SiteArchive(ctx, request(archive, "write"))
	if err != nil || restored.Msg.Archived || restored.Msg.Id != "east" || restored.Msg.Address != "Новый адрес" || !slices.Equal(restored.Msg.GetFloors().GetNumbers(), []int32{0, 1}) {
		t.Fatal(restored, err)
	}
	if _, err := c.RoomSave(ctx, request(save, "write")); err != nil {
		t.Fatal(err)
	}
}

func TestSharedTeachingRooms(t *testing.T) {
	ctx := t.Context()
	s := New(roomDB(t))
	first := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII)
	other := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_DERMATOVENEROLOGII)
	third := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	create := func(id string) *pb.RoomRecord {
		res, err := s.RoomSave(ctx, connect.NewRequest(&pb.RoomSaveRequest{Room: &pb.Room{Id: id, Name: id, Location: "Улица 1", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING}, Departments: &pb.RoomDepartments{Ids: []int32{first, other, first}}}))
		if err != nil || len(res.Msg.Room.Departments.Ids) != 2 {
			t.Fatal(res, err)
		}
		return res.Msg
	}
	a, b := create("101"), create("201")
	change := &pb.DepartmentRoomChange{RoomId: "101", ExpectedRevision: a.Revision, Assigned: true, Capacity: new(int32(50))}
	req := connect.NewRequest(&pb.DepartmentRoomsApplyRequest{DepartmentId: third, Changes: []*pb.DepartmentRoomChange{change, {RoomId: "201", ExpectedRevision: b.Revision + 1, Assigned: true}}})
	if _, err := s.DepartmentRoomsApply(ctx, req); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatal(err)
	}
	latest, err := s.RoomByID(ctx, connect.NewRequest(&pb.RoomByIDRequest{Id: "101"}))
	if err != nil || latest.Msg.Revision != a.Revision {
		t.Fatal("partial write", latest, err)
	}
	req.Msg.Changes = req.Msg.Changes[:1]
	added, err := s.DepartmentRoomsApply(ctx, req)
	if err != nil || len(added.Msg.Rooms[0].Room.Departments.Ids) != 3 || added.Msg.Rooms[0].Room.GetCapacity() != 50 {
		t.Fatal(added, err)
	}
	change.ExpectedRevision = added.Msg.Rooms[0].Revision
	change.Assigned = false
	change.Capacity = nil
	removed, err := s.DepartmentRoomsApply(ctx, req)
	if err != nil || !slices.Equal(removed.Msg.Rooms[0].Room.Departments.Ids, a.Room.Departments.Ids) || removed.Msg.Rooms[0].Room.GetCapacity() != 50 {
		t.Fatal(removed, err)
	}
}
