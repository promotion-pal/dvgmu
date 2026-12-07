package rooms

import (
	"crypto/rand"
	"io/fs"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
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
		{"negative capacity", func(r *pb.Room) { r.Capacity = new(int32(-1)) }},
		{"missing closing time", func(r *pb.Room) { r.OpensAt = new(int32(480)) }},
		{"overlapping dates", func(r *pb.Room) {
			r.Closures = []*pb.Closure{{DateFrom: "2026-10-10", DateTo: "2026-10-15"}, {DateFrom: "2026-10-15", DateTo: "2026-10-20"}}
		}},
		{"invalid calendar date", func(r *pb.Room) { r.Closures = []*pb.Closure{{DateFrom: "2026-02-29", DateTo: "2026-03-01"}} }},
	} {
		r := &pb.Room{Id: "ext", Name: "Клиника", Purpose: pb.RoomPurpose_ROOM_PURPOSE_TEACHING, Ownership: pb.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL}
		if err := validate(r); err != nil {
			t.Fatal(err)
		}
		tc.change(r)
		if connect.CodeOf(validate(r)) != connect.CodeInvalidArgument {
			t.Error(tc.name)
		}
	}
}

func roomDB(t *testing.T) *gorm.DB {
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
	if _, err := migrations.Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return db
}

func request[T any](msg *T, token string) *connect.Request[T] {
	r := connect.NewRequest(msg)
	r.Header().Set("Authorization", "Bearer "+token)
	return r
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
	if !slices.Equal(names, []string{"classroom=Аудитория", "laboratory=Лаборатория", "office=Кабинет", "restroom=Санузел", "technical=Техническое помещение"}) {
		t.Fatal(names)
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
}

func TestRoomPlacementAndEquipment(t *testing.T) {
	_, handler := api.NewRoomServiceHandler(New(roomDB(t)), connect.WithInterceptors(Authenticate("read", "write")))
	server := httptest.NewServer(handler)
	defer server.Close()
	c := api.NewRoomServiceClient(server.Client(), server.URL, connect.WithProtoJSON())
	ctx := t.Context()
	site := &pb.Site{Id: "building-1", Name: "Корпус № 1", Address: "Владивосток, ул. Учебная, 1"}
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
