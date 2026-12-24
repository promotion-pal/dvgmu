package grpc_test

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	fund "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type interruptedSiteDirectory struct {
	api.UnimplementedRoomServiceHandler
	unavailable atomic.Bool
	saved       atomic.Pointer[fund.Site]
}

type delayedProjection struct {
	api.UnimplementedRoomServiceHandler
	siteFetches atomic.Int64
	roomFetches atomic.Int64
	waiting     chan struct{}
	release     chan struct{}
}

func (d *delayedProjection) SiteFetch(context.Context, *connect.Request[fund.SiteFetchRequest]) (*connect.Response[fund.SiteFetchResponse], error) {
	rev := d.siteFetches.Add(1)
	return connect.NewResponse(&fund.SiteFetchResponse{
		CatalogRevision: rev,
		Sites:           []*fund.Site{{Id: "main", Name: "Главный", Address: "Адрес", Revision: rev}},
	}), nil
}

func (d *delayedProjection) RoomChangesFetch(ctx context.Context, _ *connect.Request[fund.RoomChangesFetchRequest]) (*connect.Response[fund.RoomChangesFetchResponse], error) {
	rev := d.roomFetches.Add(1)
	name, number := "Учебная аудитория", "201"
	if rev == 1 {
		name, number = "Старое название", "101"
		close(d.waiting)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-d.release:
		}
	}
	return connect.NewResponse(&fund.RoomChangesFetchResponse{Changes: []*fund.RoomRecord{{
		Revision: rev, Room: &fund.Room{Id: "a", Name: name, RoomNumber: number, SiteId: "main", Purpose: fund.RoomPurpose_ROOM_PURPOSE_TEACHING},
	}}}), nil
}

func TestRoomRefreshProjectsOnlyNewerVersionsWithoutHoldingScheduleLockOnNetwork(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	db := testDatabase(t)
	if err := db.Exec("UPDATE room_directory_cursor SET legacy_imported = true WHERE singleton").Error; err != nil {
		t.Fatal(err)
	}
	directory := &delayedProjection{waiting: make(chan struct{}), release: make(chan struct{})}
	_, handler := api.NewRoomServiceHandler(directory)
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	store := storage.New(db)
	store.ConnectRooms(server.Client(), server.URL, "test")

	slow := make(chan error, 1)
	go func() { slow <- store.RefreshRooms(ctx) }()
	select {
	case <-directory.waiting:
	case <-ctx.Done():
		t.Fatal("first refresh did not reach Facilities")
	}
	writeCtx, stopWrite := context.WithTimeout(ctx, time.Second)
	writeErr := store.Write(writeCtx, func(tx *storage.Storage) error {
		_, err := tx.Terms(writeCtx, time.Time{})
		return err
	})
	stopWrite()
	if writeErr != nil {
		t.Fatal("schedule transaction waited for the network call:", writeErr)
	}
	if err := store.RefreshRooms(ctx); err != nil {
		t.Fatal("newer directory state waited for the older fetch:", err)
	}
	close(directory.release)
	if err := <-slow; err != nil {
		t.Fatal(err)
	}
	room, err := store.Room(ctx, "a")
	if err != nil || room.Name != "Учебная аудитория" || room.RoomNumber != "201" || room.DirectoryRevision != 2 || room.Site.DirectoryRevision != 2 {
		t.Fatalf("older response overwrote newer data: %+v, %v", room, err)
	}
}

func (d *interruptedSiteDirectory) SiteFetch(context.Context, *connect.Request[fund.SiteFetchRequest]) (*connect.Response[fund.SiteFetchResponse], error) {
	result := &fund.SiteFetchResponse{}
	if site := d.saved.Load(); site != nil {
		result.Sites = []*fund.Site{site}
	}
	return connect.NewResponse(result), nil
}

func (d *interruptedSiteDirectory) SiteSave(_ context.Context, req *connect.Request[fund.SiteSaveRequest]) (*connect.Response[fund.SiteSaveResponse], error) {
	if d.unavailable.Load() {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("directory offline"))
	}
	site := req.Msg.GetSite()
	site.Revision = 1
	d.saved.Store(site)
	return connect.NewResponse(&fund.SiteSaveResponse{Site: site}), nil
}

func (*interruptedSiteDirectory) RoomChangesFetch(context.Context, *connect.Request[fund.RoomChangesFetchRequest]) (*connect.Response[fund.RoomChangesFetchResponse], error) {
	return connect.NewResponse(&fund.RoomChangesFetchResponse{}), nil
}

func TestCatalogSaveReportsUnconfirmedFacilitiesSync(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	store := storage.New(db)
	s := service.New(store, time.UTC, nil)
	directory := &interruptedSiteDirectory{}
	directory.unavailable.Store(true)
	_, handler := api.NewRoomServiceHandler(directory)
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	store.ConnectRooms(server.Client(), server.URL, "test")

	input := &pb.Catalog{
		Terms: []*pb.Term{{Id: "term", Name: "Осень", DateFrom: "2026-09-01", DateTo: "2026-12-31"}},
		Sites: []*pb.Site{{Id: "main", Name: "Главный", Address: "Адрес"}},
	}
	result, err := s.SaveCatalogWithSync(ctx, input)
	if err != nil || result.GetFacilitiesWarning() == "" {
		t.Fatalf("committed catalog must report a warning, got %v, %v", result, err)
	}
	terms, err := s.Terms(ctx, "")
	if err != nil || len(terms) != 1 || terms[0].GetId() != "term" {
		t.Fatalf("saved terms: %v, %v", terms, err)
	}
	if directory.saved.Load() != nil {
		t.Fatal("Facilities should still be waiting for the saved site")
	}
	directory.unavailable.Store(false)
	if err := store.RefreshRooms(ctx); err != nil {
		t.Fatal(err)
	}
	if site := directory.saved.Load(); site.GetId() != "main" || site.GetAddress() != "Адрес" {
		t.Fatalf("site was not synchronized on retry: %v", site)
	}
	if result, err := s.SaveCatalogWithSync(ctx, input); err != nil || result.GetFacilitiesWarning() != "" {
		t.Fatalf("repeat save after sync: %v, %v", result, err)
	}
}

func TestArchivedSiteDoesNotBlockCatalog(t *testing.T) {
	url, token := os.Getenv("FACILITIES_TEST_URL"), os.Getenv("FACILITIES_TEST_TOKEN")
	if url == "" || token == "" {
		t.Skip("requires a disposable facilities service and FACILITIES_TEST_URL/TOKEN")
	}
	ctx := t.Context()
	headers := map[string]string{"Authorization": "Bearer " + token}
	db := testDatabase(t)
	store := storage.New(db)
	store.ConnectRooms(http.DefaultClient, url, token)
	s := service.New(store, time.UTC, nil)
	owner := api.NewRoomServiceClient(http.DefaultClient, url)
	main, other := rand.Text(), rand.Text()
	existing, attached, rejected := rand.Text(), rand.Text(), rand.Text()
	room := func(id, site string) *pb.Room {
		return &pb.Room{Id: id, Name: "Аудитория", Site: &pb.Site{Id: site}, Capacity: 20, OpensAt: 480, ClosesAt: 1200}
	}
	result, err := s.SaveCatalogWithSync(ctx, &pb.Catalog{
		Sites: []*pb.Site{{Id: main, Name: "Главный", Address: "Адрес"}, {Id: other, Name: "Другой", Address: "Адрес"}},
		Rooms: []*pb.Room{room(existing, other), room(attached, main)},
	})
	if err != nil || result.GetFacilitiesWarning() != "" {
		t.Fatal(result, err)
	}
	setArchived := func(revision int64, archived bool) *fund.Site {
		t.Helper()
		site, err := owner.SiteArchive(ctx, signed(&fund.SiteArchiveRequest{Id: main, ExpectedRevision: revision, Archived: archived}, headers))
		if err != nil {
			t.Fatal(err)
		}
		return site.Msg
	}
	site := setArchived(1, true)
	for _, rooms := range [][]*pb.Room{
		{room(rejected, main)},
		{room(existing, main)},
		{room(attached, main), room(existing, main)},
	} {
		if err := s.SaveCatalog(ctx, &pb.Catalog{Rooms: rooms}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("new binding to the archived site: %v", err)
		}
	}
	edit := room(attached, main)
	edit.Name = "Аудитория в архивном корпусе"
	if result, err := s.SaveCatalogWithSync(ctx, &pb.Catalog{Rooms: []*pb.Room{edit}}); err != nil || result.GetFacilitiesWarning() != "" {
		t.Fatalf("existing binding: %v, %v", result, err)
	}
	if err := db.Exec(`INSERT INTO rooms (id,name,site_id,capacity,opens_at,closes_at,directory_pending)
		VALUES (?, 'Аудитория', ?, 20,480,1200,true)`, rejected, main).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE rooms SET site_id = ?, directory_pending = true WHERE id = ?", main, existing).Error; err != nil {
		t.Fatal(err)
	}
	for range 2 {
		catalog, err := s.Catalog(ctx, true)
		if err != nil || slices.ContainsFunc(catalog.Rooms, func(room *pb.Room) bool { return room.Id == rejected }) ||
			!slices.ContainsFunc(catalog.Rooms, func(room *pb.Room) bool { return room.Id == existing && room.GetSite().GetId() == other }) {
			t.Fatalf("catalog after rejected sync: %v, %v", catalog, err)
		}
	}
	setArchived(site.Revision, false)
	result, err = s.SaveCatalogWithSync(ctx, &pb.Catalog{Rooms: []*pb.Room{room(rejected, main)}})
	if err != nil || result.GetFacilitiesWarning() != "" {
		t.Fatalf("retry after restoring the site: %v, %v", result, err)
	}
	record, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: rejected}, headers))
	if err != nil || record.Msg.Room.SiteId != main {
		t.Fatal(record, err)
	}
}

func TestArchivedSiteDoesNotBlockLegacyRoomImport(t *testing.T) {
	url, token := os.Getenv("FACILITIES_TEST_URL"), os.Getenv("FACILITIES_TEST_TOKEN")
	if url == "" || token == "" {
		t.Skip("requires a disposable facilities service and FACILITIES_TEST_URL/TOKEN")
	}
	ctx := t.Context()
	headers := map[string]string{"Authorization": "Bearer " + token}
	store := storage.New(testDatabase(t))
	s := service.New(store, time.UTC, nil)
	site := &pb.Site{Id: rand.Text(), Name: "Корпус", Address: "Адрес"}
	room := &pb.Room{Id: rand.Text(), Name: "Аудитория", Site: site, Capacity: 20, OpensAt: 480, ClosesAt: 1200}
	if err := s.SaveCatalog(ctx, &pb.Catalog{Sites: []*pb.Site{site}, Rooms: []*pb.Room{room}}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: room.Id, DepartmentId: plannerDepartment}); err != nil {
		t.Fatal(err)
	}
	owner := api.NewRoomServiceClient(http.DefaultClient, url)
	remote, err := owner.SiteSave(ctx, signed(&fund.SiteSaveRequest{Site: &fund.Site{Id: site.Id, Name: site.Name, Address: site.Address}}, headers))
	if err != nil {
		t.Fatal(err)
	}
	setArchived := func(revision int64, archived bool) *fund.Site {
		t.Helper()
		result, err := owner.SiteArchive(ctx, signed(&fund.SiteArchiveRequest{Id: site.Id, ExpectedRevision: revision, Archived: archived}, headers))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg
	}
	archived := setArchived(remote.Msg.Site.Revision, true)
	store.ConnectRooms(http.DefaultClient, url, token)
	for range 2 {
		catalog, err := s.Catalog(ctx, false)
		if err != nil || slices.ContainsFunc(catalog.Rooms, func(r *pb.Room) bool { return r.Id == room.Id }) {
			t.Fatalf("catalog with a rejected legacy room: %v, %v", catalog, err)
		}
	}
	links, err := store.RoomDepartments(ctx, []string{room.Id})
	if err != nil || !slices.Equal(links, []int32{plannerDepartment}) {
		t.Fatalf("local legacy room departments: %v, %v", links, err)
	}
	setArchived(archived.Revision, false)
	result, err := s.SaveCatalogWithSync(ctx, &pb.Catalog{Rooms: []*pb.Room{room}})
	if err != nil || result.GetFacilitiesWarning() != "" {
		t.Fatalf("room save after restoring the site: %v, %v", result, err)
	}
	record, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: room.Id}, headers))
	if err != nil || record.Msg.Room.SiteId != site.Id || !slices.Equal(record.Msg.Room.GetDepartments().GetIds(), links) {
		t.Fatalf("restored legacy room: %v, %v", record, err)
	}
}

func TestRoomDirectoryPlacement(t *testing.T) {
	url := os.Getenv("FACILITIES_TEST_URL")
	token := os.Getenv("FACILITIES_TEST_TOKEN")
	if url == "" || token == "" {
		t.Skip("requires a disposable facilities service and FACILITIES_TEST_URL/TOKEN")
	}
	ctx := t.Context()
	headers := map[string]string{"Authorization": "Bearer " + token}
	db := testDatabase(t)
	store := storage.New(db)
	s := service.New(store, time.UTC, func(context.Context) ([]service.Group, error) { return nil, nil }, "term")
	owner := api.NewRoomServiceClient(http.DefaultClient, url)
	id := rand.Text()
	siteID := rand.Text()
	legacy := &pb.Room{Id: id, Name: "Аудитория", Site: &pb.Site{Id: siteID}, Capacity: 40, OpensAt: 480, ClosesAt: 1200}
	if err := s.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Осень", DateFrom: "2026-09-01", DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Терапия"}},
		Sites:    []*pb.Site{{Id: siteID, Name: "Главный", Address: "Адрес"}}, Rooms: []*pb.Room{legacy},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: id, DepartmentId: plannerDepartment}); err != nil {
		t.Fatal(err)
	}
	otherDepartment := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_DERMATOVENEROLOGII)
	if err := db.Exec("INSERT INTO department_rooms (room_id, department_id) VALUES (?, ?)", id, otherDepartment).Error; err != nil {
		t.Fatal(err)
	}
	migrations := testMigrations(t, db)
	if _, err := migrations.DownTo(ctx, 22); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE room_directory_cursor SET revision = 100000 WHERE singleton").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	store.ConnectRooms(http.DefaultClient, url, token)
	if err := store.RefreshRooms(ctx); err != nil {
		t.Fatal(err)
	}
	record, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: id}, headers))
	if err != nil || record.Msg.Room.GetCapacity() != 40 || record.Msg.Room.SiteId != siteID ||
		!slices.Equal(record.Msg.Room.GetDepartments().GetIds(), []int32{plannerDepartment, otherDepartment}) {
		t.Fatal(record, err)
	}
	sites, err := owner.SiteFetch(ctx, signed(&fund.SiteFetchRequest{Limit: 500}, headers))
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(sites.Msg.Sites, func(site *fund.Site) bool { return site.Id == siteID })
	if i < 0 || sites.Msg.Sites[i].Address != "Адрес" {
		t.Fatal(sites.Msg)
	}
	site := sites.Msg.Sites[i]
	site.Address = "Новый адрес"
	if _, err := owner.SiteSave(ctx, signed(&fund.SiteSaveRequest{Site: site}, headers)); err != nil {
		t.Fatal(err)
	}
	if _, err := owner.RoomSave(ctx, signed(&fund.RoomSaveRequest{
		Room: record.Msg.Room, ExpectedRevision: record.Msg.Revision,
		Placement: &fund.RoomPlacement{SiteId: siteID, RoomNumber: "201"},
	}, headers)); err != nil {
		t.Fatal(err)
	}
	if err := store.RefreshRooms(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.DownTo(ctx, 30); err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	catalog, err := s.Catalog(ctx, false)
	if err != nil || !slices.ContainsFunc(catalog.Sites, func(site *pb.Site) bool { return site.Id == siteID && site.Address == "Новый адрес" }) {
		t.Fatal(catalog, err)
	}
	if !slices.ContainsFunc(catalog.Rooms, func(room *pb.Room) bool {
		return room.Id == id && room.GetSite().GetAddress() == "Новый адрес" && room.RoomNumber == "201"
	}) {
		t.Fatalf("room uses an outdated site address or lost its projected room number: %v", catalog.Rooms)
	}
	if err := s.SaveCatalog(ctx, &pb.Catalog{Sites: []*pb.Site{{Id: siteID, Name: "Корпус", Address: "Новый адрес"}}}); err != nil {
		t.Fatal(err)
	}
	sites, err = owner.SiteFetch(ctx, signed(&fund.SiteFetchRequest{Limit: 500}, headers))
	if err != nil || !slices.ContainsFunc(sites.Msg.Sites, func(site *fund.Site) bool { return site.Id == siteID && site.Name == "Корпус" }) {
		t.Fatal(sites, err)
	}
	update := func(room *fund.Room, rev int64) *fund.RoomRecord {
		t.Helper()
		saved, err := owner.RoomSave(ctx, signed(&fund.RoomSaveRequest{Room: room, ExpectedRevision: rev}, headers))
		if err != nil {
			t.Fatal(err)
		}
		return saved.Msg
	}
	room := update(&fund.Room{Id: rand.Text(), Name: "Партнёрская клиника", Ownership: fund.RoomOwnership_ROOM_OWNERSHIP_EXTERNAL, Purpose: fund.RoomPurpose_ROOM_PURPOSE_TEACHING}, 0)
	roomID := room.Room.Id
	if err := s.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: roomID, DepartmentId: plannerDepartment}); err != nil {
		t.Fatalf("assign immediately after creation: %v", err)
	}
	links, err := store.AssignedRooms(ctx, plannerDepartment)
	if err != nil || !slices.ContainsFunc(links, func(room models.Room) bool { return room.ID == roomID }) {
		t.Fatalf("new room assignment: %v, %v", links, err)
	}
	record, err = owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: roomID}, headers))
	if err != nil || !slices.Equal(record.Msg.Room.GetDepartments().GetIds(), []int32{plannerDepartment}) {
		t.Fatal(record, err)
	}
	room = record.Msg
	input := &pb.EventInput{TermId: "term", SubjectId: "subject", Type: enum.EventType_EVENT_TYPE_LECTURE, InstructorId: "teacher",
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, ExpectedAttendance: 20, RoomId: roomID, Date: "2026-11-24", StartMinute: new(int32(600)), DurationMinutes: 45}
	actor := service.Actor{ID: "scheduler", CanEdit: true, CanPublish: true}
	draft, err := s.Save(ctx, &rpc.EventSaveRequest{Details: input}, actor)
	if err != nil {
		t.Fatal(err)
	}
	publish := &rpc.EventPublishRequest{Id: draft[0].Id, Revision: draft[0].Revision}
	room.Room.Closures = []*fund.Closure{{DateFrom: "2026-11-23", DateTo: "2026-11-24", Reason: "Ремонт"}}
	room = update(room.Room, room.Revision)
	blocked, err := s.Publish(ctx, publish)
	if err != nil || len(blocked.Events) != 0 || !slices.ContainsFunc(blocked.Issues, func(i *pb.Issue) bool { return i.Type == enum.IssueType_ISSUE_TYPE_AVAILABILITY }) {
		t.Fatalf("publish after closure: %v %v", blocked, err)
	}
	if _, err := s.Save(ctx, &rpc.EventSaveRequest{Details: input}, actor); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("draft on last closed day: %v", err)
	}
	slots, err := s.Slots(ctx, &rpc.SlotsFetchRequest{Details: input, DateFrom: "2026-11-24", DateTo: "2026-11-25"}, true)
	if err != nil || len(slots.Slots) == 0 || slices.ContainsFunc(slots.Slots, func(slot *pb.Slot) bool { return slot.Date != "2026-11-25" }) {
		t.Fatalf("closure boundary: %v %v", slots, err)
	}
	work, err := s.SaveWorkload(ctx, &rpc.WorkloadItem{Id: "f9ef0165-7dcd-480a-abaf-f6b468cc812c", TermId: "term", SubjectId: "subject", Type: enum.EventType_EVENT_TYPE_LAB, DepartmentId: plannerDepartment, Audiences: input.Audiences, DateFrom: "2026-11-01", DateTo: "2026-12-15", HoursPerClass: 1, PlannedHours: 3})
	if err != nil {
		t.Fatal(err)
	}
	day := &rpc.WorkloadDay{WorkloadId: work.Id, Revision: work.Revision, ExpectedAttendance: 15, Date: input.Date, Repeat: &rpc.WorkloadRepeat{DateTo: "2026-12-01", Weekday: 2, Recurrence: enum.Recurrence_RECURRENCE_WEEKLY}}
	grid, err := s.WorkloadGrid(ctx, &rpc.WorkloadGridFetchRequest{Day: day, RoomId: roomID, StartMinute: 510})
	if err != nil || len(grid.Dates) != 2 || len(grid.Dates[0].Blockers) == 0 || len(grid.Dates[1].Blockers) != 0 {
		t.Fatal(grid, err)
	}
	place := &rpc.WorkloadPlaceRequest{Day: day, RoomId: roomID, StartMinute: 510, RequestId: "f9ef0165-7dcd-480a-abaf-f6b468cc812d", SelectedDates: []string{input.Date}}
	if _, err := s.PlaceWorkload(ctx, place, actor); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("closed placement: %v", err)
	}
	place.SelectedDates = []string{"2026-12-01"}
	if _, err := s.PlaceWorkload(ctx, place, actor); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveCatalog(ctx, &pb.Catalog{Bookings: []*pb.Booking{{Id: "exam", RoomId: roomID, Date: input.Date, StartMinute: 780, DurationMinutes: 45, Title: "Бронь"}}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("closed booking: %v", err)
	}
	room.Room.Closures = nil
	room.Room.Capacity = new(int32(10))
	room = update(room.Room, room.Revision)
	issues, err := s.Check(ctx, draft[0].Id)
	if err != nil || !slices.ContainsFunc(issues, func(i *pb.Issue) bool { return i.Type == enum.IssueType_ISSUE_TYPE_CAPACITY }) {
		t.Fatal(issues, err)
	}
	room.Room.Capacity = nil
	room = update(room.Room, room.Revision)
	published, err := s.Publish(ctx, publish)
	if err != nil || len(published.Events) != 1 {
		t.Fatal(published, err)
	}
	visibility := func(want bool) {
		t.Helper()
		c, err := s.Catalog(ctx, false)
		if err != nil || slices.ContainsFunc(c.Rooms, func(r *pb.Room) bool { return r.Id == roomID }) != want {
			t.Fatalf("catalog: %v %v", c, err)
		}
	}
	archive := func(state bool) {
		t.Helper()
		r, err := owner.RoomArchive(ctx, signed(&fund.RoomArchiveRequest{Id: roomID, ExpectedRevision: room.Revision, Archived: state}, headers))
		if err != nil {
			t.Fatal(err)
		}
		room = r.Msg
	}
	archive(true)
	visibility(false)
	history, err := s.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: input.Date}})
	if err != nil || len(history.Events) != 1 || history.Events[0].Room != "Партнёрская клиника" {
		t.Fatal(history, err)
	}
	archive(false)
	visibility(true)
	room.Room.Purpose = fund.RoomPurpose_ROOM_PURPOSE_NON_TEACHING
	update(room.Room, room.Revision)
	assigned, err := owner.RoomDepartmentSave(ctx, signed(&fund.RoomDepartmentSaveRequest{
		RoomId: roomID, DepartmentId: otherDepartment, ExpectedDepartmentIds: []int32{plannerDepartment},
	}, headers))
	if err != nil || !slices.Equal(assigned.Msg.Record.Room.GetDepartments().GetIds(), []int32{otherDepartment}) {
		t.Fatal(assigned, err)
	}
	visibility(false)
	board, err := s.DepartmentBoard(ctx, &rpc.DepartmentBoardFetchRequest{DepartmentId: otherDepartment, TermId: "term", MinBreak: 10}, nil)
	if err != nil || slices.ContainsFunc(board.Rooms, func(r *pb.Room) bool { return r.Id == roomID }) {
		t.Fatalf("non-teaching room in department board: %v, %v", board, err)
	}
	if err := s.ReplaceDepartmentRoom(ctx, &rpc.DepartmentRoomReplaceRequest{RoomId: roomID, ExpectedDepartmentIds: []int32{otherDepartment}}); err != nil {
		t.Fatalf("clear non-teaching room assignment: %v", err)
	}
	legacy.Name = "Новое название"
	if err := s.SaveCatalog(ctx, &pb.Catalog{Rooms: []*pb.Room{legacy}}); err != nil {
		t.Fatal(err)
	}
	renamed, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: id}, headers))
	if err != nil || renamed.Msg.Room.Name != legacy.Name {
		t.Fatal(renamed, err)
	}
	if _, err := owner.RoomDepartmentSave(ctx, signed(&fund.RoomDepartmentSaveRequest{
		RoomId: id, DepartmentId: otherDepartment, ExpectedDepartmentIds: []int32{plannerDepartment, otherDepartment},
	}, headers)); err != nil {
		t.Fatal(err)
	}
	assignments, err := s.DepartmentRooms(ctx)
	assignments = slices.DeleteFunc(assignments, func(link *rpc.DepartmentRoom) bool {
		return link.RoomId != id && link.RoomId != roomID
	})
	if err != nil || len(assignments) != 1 || assignments[0].RoomId != id || assignments[0].DepartmentId != otherDepartment {
		t.Fatal(assignments, err)
	}
}

func TestHeadSharedRoomDirectory(t *testing.T) {
	url, token := os.Getenv("FACILITIES_TEST_URL"), os.Getenv("FACILITIES_TEST_TOKEN")
	if url == "" || token == "" {
		t.Skip("requires a disposable facilities service and FACILITIES_TEST_URL/TOKEN")
	}
	ctx := t.Context()
	store := storage.New(testDatabase(t))
	store.ConnectRooms(http.DefaultClient, url, token)
	svc := service.New(store, time.UTC, nil)
	owner := api.NewRoomServiceClient(http.DefaultClient, url)
	headers := map[string]string{"Authorization": "Bearer " + token}
	other := int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY)
	id := rand.Text()
	_, err := owner.RoomSave(ctx, signed(&fund.RoomSaveRequest{Room: &fund.Room{Id: id, Name: "Аудитория", RoomNumber: "201", Location: "Адрес", Purpose: fund.RoomPurpose_ROOM_PURPOSE_TEACHING}, DepartmentId: &other}, headers))
	if err != nil {
		t.Fatal(err)
	}
	actor := service.Actor{ID: "head", AssignmentDepartments: []int32{plannerDepartment}, HeadedDepartments: []int32{plannerDepartment}}
	fetch := func() *rpc.TeachingRoom {
		t.Helper()
		res, err := svc.MyRooms(ctx, actor, plannerDepartment)
		if err != nil {
			t.Fatal(err)
		}
		for _, room := range res.Rooms {
			if room.Id == id {
				return room
			}
		}
		t.Fatal("missing teaching room")
		return nil
	}
	room := fetch()
	if !slices.Equal(room.DepartmentIds, []int32{other}) {
		t.Fatal(room)
	}
	for _, assign := range []bool{true, false} {
		change := &rpc.TeachingRoomChange{RoomId: id, Assigned: assign, ExpectedRevision: room.Revision}
		if assign {
			change.Capacity = new(int32(38))
		}
		if err := svc.SaveMyRooms(ctx, actor, &rpc.MyRoomsSaveRequest{DepartmentId: plannerDepartment, Changes: []*rpc.TeachingRoomChange{change}}); err != nil {
			t.Fatal(err)
		}
		room = fetch()
		if room.Capacity != 38 || !slices.Contains(room.DepartmentIds, other) || slices.Contains(room.DepartmentIds, plannerDepartment) != assign {
			t.Fatal(room)
		}
		saved, err := owner.RoomByID(ctx, signed(&fund.RoomByIDRequest{Id: id}, headers))
		if err != nil || !slices.Equal(saved.Msg.Room.Departments.Ids, room.DepartmentIds) || saved.Msg.Room.GetCapacity() != 38 {
			t.Fatal(saved, err)
		}
	}
}
