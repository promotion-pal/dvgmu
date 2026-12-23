package grpc

import (
	"context"
	"dvgmu/api/internal/auth"
	rooms "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	rc "fesmu/contract/roomcalendar"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	"dvgmu/api/internal/storage"
	enum "fesmu/contract/fesmu/enum/v1"
	pb "fesmu/contract/fesmu/service/v1"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestHallBookingOccupancyPostgres(t *testing.T) {
	dsn := os.Getenv("HALL_TEST_DSN")
	if dsn == "" {
		t.Skip("set HALL_TEST_DSN to an isolated PostgreSQL instance")
	}
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	admin := stdlib.OpenDB(*config)
	t.Cleanup(func() { admin.Close() })
	schema := fmt.Sprintf("hall_test_%d", time.Now().UnixNano())
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec("DROP SCHEMA " + schema + " CASCADE"); err != nil {
			t.Error(err)
		}
	})
	config.RuntimeParams["search_path"] = schema
	pool := stdlib.OpenDB(*config)
	t.Cleanup(func() { pool.Close() })
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: pool}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob("../../migrations/infrastructure/*_hall*.sql")
	if err != nil || len(files) == 0 {
		t.Fatal("hall migrations", err)
	}
	files = append(files, "../../migrations/infrastructure/20261001100000_computer_class.sql", "../../migrations/infrastructure/20261013100000_computer_class_kind.sql")
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		up, _, _ := strings.Cut(string(raw), "-- +goose Down")
		if _, err := pool.ExecContext(ctx, up); err != nil {
			t.Fatal(file, err)
		}
	}
	hall := models.Hall{Name: "Тестовый зал", Tone: "sky"}
	if err := db.Create(&hall).Error; err != nil {
		t.Fatal(err)
	}

	store := storage.HallStorageNew(db)
	h := HallNewController(service.NewHallService(slog.New(slog.NewTextHandler(io.Discard, nil)), store, store))
	h.Settings = store
	create := func(start, end string) (int64, error) {
		request := booking(start, end)
		request.HallId = hall.ID
		response, err := h.HallBookingCreate(ctx, connect.NewRequest(request))
		if err != nil {
			return 0, err
		}
		return response.Msg.GetHallBookingId(), nil
	}

	type result struct {
		id  int64
		err error
	}
	start := make(chan struct{})
	results := make(chan result, 2)
	for range 2 {
		go func() {
			<-start
			id, err := create("09:00", "10:00")
			results <- result{id: id, err: err}
		}()
	}
	close(start)
	var reservedID int64
	var conflicts int
	for range 2 {
		result := <-results
		switch {
		case result.err == nil:
			reservedID = result.id
		case connect.CodeOf(result.err) == connect.CodeAlreadyExists:
			conflicts++
		default:
			t.Fatal(result.err)
		}
	}
	if reservedID == 0 || conflicts != 1 {
		t.Fatalf("expected one reservation and one conflict, got id=%d conflicts=%d", reservedID, conflicts)
	}

	assertPublic := func(wantID int64, wantStatus enum.HallBookingStatus) {
		t.Helper()
		response, err := h.HallBookingPublicFetch(ctx, connect.NewRequest(&pb.HallBookingFetchRequest{
			HallId: hall.ID, DateFrom: "2099-09-01", DateTo: "2099-09-01",
		}))
		if err != nil {
			t.Fatal(err)
		}
		list := response.Msg.GetList()
		if wantID == 0 && len(list) == 0 {
			return
		}
		if len(list) != 1 || list[0].GetId() != wantID || list[0].GetStatus() != wantStatus {
			t.Fatalf("expected occupancy id=%d status=%v, got %v", wantID, wantStatus, list)
		}
	}
	assertPublic(0, 0)
	slots := func(date string) *pb.HallAvailability {
		t.Helper()
		res, err := h.HallBookingPublicFetch(ctx, connect.NewRequest(&pb.HallBookingFetchRequest{HallId: hall.ID, DateFrom: date, DateTo: date}))
		if err != nil || res.Msg.Availability[hall.ID] == nil {
			t.Fatal("availability", err)
		}
		return res.Msg.Availability[hall.ID]
	}
	hold := slots("2099-09-01").Days["2099-09-01"]
	if hold == nil || len(hold.Reserved) != 1 || len(hold.Free) != 2 || hold.Free[0].End != "09:00" || hold.Free[1].Start != "10:00" {
		t.Fatal("pending availability", hold)
	}

	_, err = h.HallBookingStatusUpdate(ctx, connect.NewRequest(&pb.HallBookingStatusUpdateRequest{
		Id: reservedID, Status: enum.HallBookingStatus_HALL_BOOKING_STATUS_REJECTED, ReviewComment: "Отклонено",
	}))
	if err != nil {
		t.Fatal(err)
	}
	assertPublic(0, 0)
	newID, err := create("09:00", "10:00")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.HallBookingStatusUpdate(ctx, connect.NewRequest(&pb.HallBookingStatusUpdateRequest{
		Id: newID, Status: enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED,
	})); err != nil {
		t.Fatal(err)
	}
	assertPublic(newID, enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED)
	if _, err := create("09:30", "10:30"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("approved booking must block an overlap, got %v", err)
	}
	if err := db.Model(&models.HallBooking{ID: newID}).Update("status", "").Error; err != nil {
		t.Fatal(err)
	}
	assertPublic(newID, enum.HallBookingStatus_HALL_BOOKING_STATUS_APPROVED)
	if _, err := create("09:30", "10:30"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("legacy booking must block an overlap, got %v", err)
	}
	if err := store.HallBookingStatusUpdate(ctx, newID, "REJECTED", "late", "reviewer"); err != models.ErrHallBookingDecided {
		t.Fatal("second decision", err)
	}
	if err := store.HallBookingDelete(ctx, newID, "reviewer", "Перенос"); err != nil {
		t.Fatal(err)
	}
	var old models.HallBooking
	if err := db.First(&old, newID).Error; err != nil || old.Status != "CANCELLED" || old.CancelledAt == nil || old.CancelledBy != "reviewer" || old.ReviewedAt == nil || old.CancellationReason != "Перенос" {
		t.Fatalf("history: %+v %v", old, err)
	}
	assertPublic(0, 0)
	if _, err := create("09:00", "10:00"); err != nil {
		t.Fatalf("cancelled booking must not block a new request, got %v", err)
	}
	if _, err := create("10:00", "10:01"); err != nil {
		t.Fatalf("adjacent booking must be accepted, got %v", err)
	}

	// Imported pending rows can overlap even when ordinary submissions cannot.
	ids := make([]int64, 2)
	for i := range ids {
		item := models.HallBooking{HallID: hall.ID, Date: "2099-09-02", TimeStart: "12:00", TimeEnd: "13:00", Status: "PENDING"}
		if err := db.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
		ids[i] = item.ID
	}
	decisions := make(chan error, 2)
	for _, id := range ids {
		go func() { decisions <- store.HallBookingStatusUpdate(ctx, id, "APPROVED", "", "reviewer") }()
	}
	a, b := <-decisions, <-decisions
	if !(a == nil && b == models.ErrHallBookingTaken || b == nil && a == models.ErrHallBookingTaken) {
		t.Fatal(a, b)
	}

	var disabled, archivedSite, namesake atomic.Bool
	registry := http.NewServeMux()
	registry.Handle(api.RoomServiceSiteFetchProcedure, connect.NewUnaryHandler(api.RoomServiceSiteFetchProcedure, func(_ context.Context, req *connect.Request[rooms.SiteFetchRequest]) (*connect.Response[rooms.SiteFetchResponse], error) {
		if req.Header().Get("Authorization") != "Bearer test" || req.Msg.Archived == nil || *req.Msg.Archived {
			t.Error("wrong site request")
		}
		main := &rooms.Site{Id: "main", Name: "Корпус 1", Address: "ул. Учебная, 33", Archived: archivedSite.Load()}
		if len(req.Msg.SiteIds) != 0 {
			if len(req.Msg.SiteIds) != 1 || req.Msg.SiteIds[0] != "main" || req.Msg.AfterId != "" {
				t.Error("wrong site lookup")
			}
		} else if namesake.Load() {
			if req.Msg.AfterId == "" {
				return connect.NewResponse(&rooms.SiteFetchResponse{Sites: []*rooms.Site{main}, NextAfterId: "main"}), nil
			}
			if req.Msg.AfterId != "main" {
				t.Error("wrong site cursor")
			}
			return connect.NewResponse(&rooms.SiteFetchResponse{Sites: []*rooms.Site{{Id: "west", Name: main.Name, Address: "ул. Учебная, 34"}}}), nil
		}
		return connect.NewResponse(&rooms.SiteFetchResponse{Sites: []*rooms.Site{main}}), nil
	}))
	registry.Handle(api.RoomServiceRoomFetchProcedure, connect.NewUnaryHandler(api.RoomServiceRoomFetchProcedure, func(_ context.Context, req *connect.Request[rooms.RoomFetchRequest]) (*connect.Response[rooms.RoomFetchResponse], error) {
		if req.Header().Get("Authorization") != "Bearer test" || len(req.Msg.RoomIds) != 1 || req.Msg.RoomIds[0] != "lab" || req.Msg.Archived == nil || req.Msg.SiteArchived == nil {
			t.Error("wrong registry request")
		}
		enabled := !disabled.Load()
		capacity := int32(32)
		open, closeAt := int32(9*60), int32(18*60)
		room := &rooms.Room{OpensAt: &open, ClosesAt: &closeAt, Closures: []*rooms.Closure{{DateFrom: "2099-11-01", DateTo: "2099-11-02"}}, Id: "lab", Name: "Класс", SiteId: "main", RoomNumber: "205", Floor: new(int32(2)), Capacity: &capacity, Equipment: []string{"Проектор"}, Profile: &rooms.RoomProfile{Bookable: &enabled}}
		return connect.NewResponse(&rooms.RoomFetchResponse{Rooms: []*rooms.RoomRecord{{Room: room}}}), nil
	}))
	server := httptest.NewServer(registry)
	defer server.Close()
	store.ConfigureRooms(server.URL, "test")
	if err := db.Exec("INSERT INTO computer_class_sessions(date,time_start,time_end,room,title) VALUES('2099-09-01','14:00','15:00','КЛАСС 1','Тестирование')").Error; err != nil {
		t.Fatal(err)
	}
	bookings := func() []models.HallBooking {
		t.Helper()
		var rows []models.HallBooking
		if err := db.Where("hall_id = ?", hall.ID).Order("id").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		return rows
	}
	beforeLink := bookings()
	h.LinkRoom = store.LinkRoom
	link := connect.NewRequest(&pb.HallRoomLinkRequest{HallId: hall.ID, RoomId: "lab", ClassRoom: "Класс 1"})
	for _, permission := range []string{"halls.post", "infrastructure.fetch"} {
		user := auth.WithUser(ctx, &auth.User{UUID: "reader", Permissions: []string{permission}})
		if _, err := h.HallRoomLink(user, link); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatal("linked with only", permission, err)
		}
	}
	manager := auth.WithUser(ctx, &auth.User{UUID: "manager", Permissions: []string{"halls.post", "infrastructure.fetch"}})
	if _, err := h.HallRoomLink(manager, link); err != nil {
		t.Fatal(err)
	}
	if _, err := h.HallRoomLink(manager, link); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal("replaced existing binding", err)
	}
	if err := db.Exec("INSERT INTO halls(name, tone, class_room) VALUES ('Другой зал','sky',' кЛаСС 1 ')").Error; err == nil || !strings.Contains(err.Error(), "halls_class_room_key") {
		t.Fatal("duplicate class binding", err)
	}
	if len(beforeLink) < 2 || !reflect.DeepEqual(beforeLink, bookings()) {
		t.Fatal("link changed existing bookings")
	}
	if err := store.LinkRoom(ctx, 0, "lab", ""); err == nil {
		t.Fatal("duplicate room accepted")
	}
	if _, err := h.HallRoomLinksFetch(ctx, connect.NewRequest(&pb.HallFetchRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatal("guest read links", err)
	}
	if _, err := h.HallRoomLink(ctx, connect.NewRequest(&pb.HallRoomLinkRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatal("guest wrote link", err)
	}
	public, err := h.HallFetch(ctx, connect.NewRequest(&pb.HallFetchRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range public.Msg.List {
		if item.Id == hall.ID && (item.Name != "Класс" || item.Building != "Корпус 1" || item.GetFloor() != 2 || item.RoomNumber != "205" || item.Capacity != 32) {
			t.Fatal("public room metadata", item)
		}
		if item.RoomId != "" || item.ClassRoom != "" {
			t.Fatal("public link")
		}
	}
	halls, err := store.HallFetch(ctx)
	if err != nil {
		t.Fatal(err)
	}
	linked := halls[len(halls)-1]
	if linked.ID != hall.ID || linked.Building != "Корпус 1" || linked.Capacity != 32 || len(linked.Equipment) != 1 || linked.Unavailable {
		t.Fatal(linked)
	}
	namesake.Store(true)
	public, err = h.HallFetch(ctx, connect.NewRequest(&pb.HallFetchRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	item := public.Msg.List[len(public.Msg.List)-1]
	if item.Id != hall.ID || item.Building != "Корпус 1 · ул. Учебная, 33" || item.RoomId != "" || item.ClassRoom != "" {
		t.Fatal("single linked hall with namesake site on next page", item)
	}
	namesake.Store(false)
	if _, err := create("14:30", "15:30"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatal("session conflict", err)
	}
	request := booking("15:00", "16:00")
	request.HallId = hall.ID
	request.Equipment = []string{"Чужая техника"}
	if _, err := h.HallBookingCreate(ctx, connect.NewRequest(request)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("unknown equipment", err)
	}
	request.Equipment = []string{"Проектор"}
	response, err := h.HallBookingCreate(ctx, connect.NewRequest(request))
	if err != nil {
		t.Fatal(err)
	}
	calendar := slots("2099-09-01")
	if calendar.GetHours().GetStart() != "09:00" || calendar.Hours.End != "18:00" || len(calendar.Closures) != 1 {
		t.Fatal("hours", calendar)
	}
	for _, w := range calendar.Days["2099-09-01"].Free {
		if w.Start < "16:00" && w.End > "14:00" {
			t.Fatal("class and hold", w)
		}
	}
	for _, date := range []string{"2099-11-01", "2099-11-02"} {
		b := booking("12:00", "13:00")
		b.Date = date
		b.HallId = hall.ID
		if _, err := h.HallBookingCreate(ctx, connect.NewRequest(b)); connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatal("closure", err)
		}
	}
	if _, err := create("08:00", "09:00"); err == nil {
		t.Fatal("outside hours")
	}
	archivedSite.Store(true)
	if slots("2099-09-01").Hours != nil {
		t.Fatal("archived site available")
	}
	archivedSite.Store(false)
	disabled.Store(true)
	if slots("2099-09-01").Hours != nil {
		t.Fatal("disabled calendar")
	}
	if err := store.HallBookingStatusUpdate(ctx, response.Msg.HallBookingId, "APPROVED", "", "user"); err == nil {
		t.Fatal("disabled room approved")
	}
	if _, err := create("16:00", "17:00"); err == nil {
		t.Fatal("disabled room accepted")
	}
	disabled.Store(false)
	if err := store.HallBookingStatusUpdate(ctx, response.Msg.HallBookingId, "APPROVED", "", "user"); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&old, newID).Error; err != nil || old.Status != "CANCELLED" {
		t.Fatal("lost old booking", err)
	}

	t.Run("ClassCalendar", func(t *testing.T) {
		classes := storage.ComputerClassStorageNew(db)
		lesson := &models.ComputerClassSession{Room: " класс 1 ", Date: "2099-09-01", TimeStart: "15:30", TimeEnd: "16:30", Title: "Закрытое название"}
		if _, err := classes.ComputerClassSessionCreate(ctx, lesson); err != models.ErrHallBookingTaken {
			t.Fatal("approved overlap", err)
		}
		lesson.TimeStart = "16:00"
		id, err := classes.ComputerClassSessionCreate(ctx, lesson)
		if err != nil {
			t.Fatal(err)
		}
		lesson.TimeStart = "15:59"
		if err := classes.ComputerClassSessionUpdate(ctx, lesson); err != models.ErrHallBookingTaken {
			t.Fatal("overlap on edit", err)
		}
		res, err := h.HallBookingPublicFetch(ctx, connect.NewRequest(&pb.HallBookingFetchRequest{HallId: hall.ID, DateFrom: lesson.Date, DateTo: lesson.Date}))
		if err != nil || len(res.Msg.Classes) != 2 || res.Msg.Classes[1].TimeStart != "16:00" {
			t.Fatal("class calendar", res, err)
		}
		if err := classes.ComputerClassSessionDelete(ctx, id); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("PublishedSchedule", func(t *testing.T) {
		mux := http.NewServeMux()
		rc.Handle(mux, rc.Published, "test", func(_ context.Context, in rc.Request) ([]rc.Slot, error) {
			if len(in.Rooms) != 1 || in.Rooms[0] != "lab" {
				t.Error(in)
			}
			return []rc.Slot{{Date: "2099-09-01", Room: "lab", Start: 960, End: 1020}}, nil
		})
		server := httptest.NewServer(mux)
		defer server.Close()
		store.ConfigureSchedule(server.URL, "test")
		defer store.ConfigureSchedule("", "")
		if _, err := create("16:00", "16:01"); connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatal("published lesson", err)
		}
		day := slots("2099-09-01").Days["2099-09-01"]
		if len(day.Free) == 0 || day.Free[len(day.Free)-1].Start != "17:00" {
			t.Fatal(day)
		}
		local := http.NewServeMux()
		store.Mount(local)
		host := httptest.NewServer(local)
		defer host.Close()
		c := rc.Client{URL: host.URL, Token: "test"}
		rows, err := c.Call(ctx, rc.Bookings, rc.Request{Rooms: []string{"lab"}, Guard: true, From: "2099-09-01", To: "2099-09-01"})
		if err != nil || len(rows) == 0 {
			t.Fatal(rows, err)
		}
		id := response.Msg.HallBookingId
		staff := auth.WithUser(ctx, &auth.User{UUID: "manager", Permissions: []string{"halls.post"}})
		guest := auth.WithUser(ctx, &auth.User{UUID: "other"})
		filter := connect.NewRequest(&pb.HallBookingFetchRequest{HallId: hall.ID, DateFrom: "2099-09-01", DateTo: "2099-09-01"})
		conflicts := func(want int) int64 {
			t.Helper()
			res, err := h.HallBookingFetch(staff, filter)
			if err != nil {
				t.Fatal(err)
			}
			for _, item := range res.Msg.List {
				if item.Id == id {
					if len(item.Conflicts) != want {
						t.Fatal("unexpected conflicts", item)
					}
					if want > 0 {
						return item.Conflicts[0].Id
					}
					return 0
				}
			}
			t.Fatal("missing booking")
			return 0
		}
		attempt := func(name string) {
			t.Helper()
			_, err := c.Call(ctx, rc.Bookings, rc.Request{Rooms: []string{"lab"}, Guard: true, Lessons: []rc.Lesson{{EventID: name, Room: "lab", Date: "2099-09-01", Start: 910, End: 970}}})
			if err != nil {
				t.Fatal(err)
			}
		}
		attempt("one")
		attempt("one")
		req := &pb.HallConflictResolveRequest{BookingId: id, ConflictId: conflicts(1)}
		pub, err := h.HallBookingPublicFetch(ctx, filter)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range pub.Msg.List {
			if len(b.Conflicts) > 0 {
				t.Fatal("public conflict")
			}
		}
		if _, err = h.HallConflictResolve(guest, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatal(err)
		}
		if _, err = h.HallConflictResolve(staff, connect.NewRequest(req)); err != nil {
			t.Fatal(err)
		}
		attempt("one")
		conflicts(0)
		if _, err = create("15:15", "15:45"); connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatal("kept booking lost", err)
		}
		attempt("two")
		req.ConflictId = conflicts(1)
		req.CancelBooking = true
		if _, err = h.HallConflictResolve(staff, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal(err)
		}
		req.Reason = "Пересечение с парой"
		if _, err = h.HallConflictResolve(staff, connect.NewRequest(req)); err != nil {
			t.Fatal(err)
		}
		if _, err = h.HallConflictResolve(staff, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatal(err)
		}
		var cancelled models.HallBooking
		if err = db.First(&cancelled, id).Error; err != nil || cancelled.Status != "CANCELLED" || cancelled.CancellationReason == "" {
			t.Fatal(cancelled, err)
		}
		server.Close()
		if _, err := create("17:00", "17:10"); connect.CodeOf(err) != connect.CodeUnavailable {
			t.Fatal("unavailable schedule", err)
		}
	})
	t.Run("Settings", func(t *testing.T) {
		testHallRules(t, ctx, h, store, hall.ID)
	})
	t.Run("ClassPriority", func(t *testing.T) {
		classes := storage.ComputerClassStorageNew(db)
		lesson := &models.ComputerClassSession{Room: "Класс 1", Date: "2099-12-01", TimeStart: "09:00", TimeEnd: "10:00", Title: "Занятие"}
		item := models.HallBooking{HallID: hall.ID, Date: lesson.Date, TimeStart: lesson.TimeStart, TimeEnd: lesson.TimeEnd, Status: "PENDING"}
		if err := db.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
		if _, err := classes.ComputerClassSessionCreate(ctx, lesson); err != models.ErrHallBookingTaken {
			t.Fatal("reserved pending", err)
		}
		cfg, err := store.Settings(ctx)
		if err != nil {
			t.Fatal(err)
		}
		cfg.Defaults.ClassPriority = true
		if err := store.SaveSettings(ctx, cfg); err != nil {
			t.Fatal(err)
		}
		if _, err := classes.ComputerClassSessionCreate(ctx, lesson); err != nil {
			t.Fatal(err)
		}
		if err := store.HallBookingStatusUpdate(ctx, item.ID, "APPROVED", "", "user"); err != models.ErrHallBookingTaken {
			t.Fatal("double booking", err)
		}
	})
}

func testHallRules(t *testing.T, ctx context.Context, h *HallHandler, store *storage.HallStorage, id int64) {
	admin := auth.WithUser(ctx, &auth.User{Roles: []string{auth.RoleAdmin}, UUID: "admin"})
	alice := auth.WithUser(ctx, &auth.User{Roles: []string{auth.RoleStudent}, UUID: "alice"})
	bob := auth.WithUser(ctx, &auth.User{Roles: []string{auth.RoleStaff}, UUID: "bob"})
	reviewerID := "2d3579a1-4984-4a14-8341-b2a30dd40529"
	reviewer := auth.WithUser(ctx, &auth.User{UUID: reviewerID, Permissions: []string{"halls.post"}})
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	code := func(err error, want connect.Code) {
		t.Helper()
		if connect.CodeOf(err) != want {
			t.Fatalf("expected %v got %v", want, err)
		}
	}
	req := connect.NewRequest(&pb.HallFetchRequest{})
	_, err := h.HallSettingsFetch(alice, req)
	code(err, connect.CodePermissionDenied)
	initial, err := h.HallSettingsFetch(admin, req)
	check(err)
	cfg := initial.Msg
	cfg.Defaults.LoginRequired = true
	rule := &pb.HallRules{ApplicantRoles: []string{"STUDENT"}, Reviewers: []string{reviewerID}, ReviewHours: 24, AllowCompeting: true, OwnerCancel: true, ReasonRequired: true, PrivateCalendar: true, HideTitle: true, HideReview: true}
	cfg.Overrides = map[int64]*pb.HallRules{id: rule}
	_, err = h.HallSettingsSave(bob, connect.NewRequest(cfg))
	code(err, connect.CodePermissionDenied)
	_, err = h.HallSettingsSave(admin, connect.NewRequest(cfg))
	check(err)
	_, err = h.HallSettingsSave(admin, connect.NewRequest(&pb.HallSettings{Defaults: &pb.HallRules{}}))
	code(err, connect.CodeAborted)
	create := func(c context.Context) (int64, error) {
		b := booking("11:00", "12:00")
		b.HallId = id
		b.Date = "2099-10-10"
		res, e := h.HallBookingCreate(c, connect.NewRequest(b))
		if e != nil {
			return 0, e
		}
		return res.Msg.HallBookingId, nil
	}
	_, err = create(ctx)
	code(err, connect.CodePermissionDenied)
	_, err = create(bob)
	code(err, connect.CodePermissionDenied)
	first, err := create(alice)
	check(err)
	second, err := create(alice)
	check(err)
	cancel := func(c context.Context, reason string) error {
		_, e := h.HallOwnerCancel(c, connect.NewRequest(&pb.HallBookingDeleteRequest{Id: second, Reason: reason}))
		return e
	}
	code(cancel(bob, "test"), connect.CodeNotFound)
	code(cancel(alice, ""), connect.CodeInvalidArgument)
	check(cancel(alice, "Перенос"))
	filter := connect.NewRequest(&pb.HallBookingFetchRequest{HallId: id, DateFrom: "2099-10-10"})
	data, err := h.HallBookingFetch(reviewer, filter)
	check(err)
	if cal := data.Msg.Availability[id]; cal == nil || cal.ReservePending || cal.Days["2099-10-10"] != nil {
		t.Fatal("competing requests blocked calendar", cal)
	}
	for _, row := range data.Msg.List {
		if row.Id == first && row.ReviewDueAt == nil {
			t.Fatal("no review deadline")
		}
	}
	code(store.HallBookingStatusUpdate(bob, first, "APPROVED", "", "bob"), connect.CodePermissionDenied)
	check(store.HallBookingStatusUpdate(reviewer, first, "APPROVED", "private", "reviewer"))
	catalog, err := h.HallFetch(ctx, req)
	check(err)
	found := false
	for _, hall := range catalog.Msg.List {
		if hall.Id == id {
			found = true
			if !hall.CalendarHidden || !hall.Unavailable {
				t.Fatal("guest restrictions missing")
			}
		}
	}
	if !found {
		t.Fatal("missing hall")
	}
	guest, err := h.HallBookingPublicFetch(ctx, filter)
	check(err)
	if len(guest.Msg.List) != 0 || len(guest.Msg.Availability) != 0 {
		t.Fatal("private calendar visible to guest")
	}
	signed, err := h.HallBookingPublicFetch(bob, filter)
	check(err)
	if day := signed.Msg.Availability[id].GetDays()["2099-10-10"]; day == nil || len(day.Free) != 2 || day.Free[0].End != "11:00" || day.Free[1].Start != "12:00" {
		t.Fatal("approved availability", day)
	}
	if len(signed.Msg.List) != 1 || signed.Msg.List[0].Title != "Занято" || signed.Msg.List[0].ReviewComment != "" {
		t.Fatal(signed.Msg.List)
	}
	_, err = create(alice)
	code(err, connect.CodeAlreadyExists)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/v1/groups/7/members" || r.Header.Get("Authorization") != "Bearer test" {
			t.Error("wrong MDM request")
		}
		fmt.Fprint(w, `{"userUuids":["bob"]}`)
	}))
	defer server.Close()
	store.ConfigureGroups(server.URL, "test")
	member, err := store.Allowed(bob, &pb.HallRules{ApplicantGroups: []int64{7}}, false)
	check(err)
	if !member {
		t.Fatal("group denied")
	}
	member, err = store.Allowed(alice, &pb.HallRules{ReviewerGroups: []int64{7}}, true)
	check(err)
	if member {
		t.Fatal("nonmember accepted")
	}
	cfg.Overrides = nil
	_, err = h.HallSettingsSave(admin, connect.NewRequest(cfg))
	check(err)
	restored, err := store.Settings(ctx)
	check(err)
	if !storage.HallRulesFor(restored, id).LoginRequired {
		t.Fatal("inheritance")
	}
}
