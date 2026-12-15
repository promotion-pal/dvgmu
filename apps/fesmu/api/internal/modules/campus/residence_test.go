package campus

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/campus/dormitory/grpc"
	"dvgmu/api/internal/modules/campus/dormitory/service"
	"dvgmu/api/internal/modules/campus/dormitory/storage"
	"dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	d "fesmu/contract/fesmu/campus/dormitory/service"
	p "fesmu/contract/fesmu/campus/portal"
	md "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

func TestResidenceDutyHistory(t *testing.T) {
	db := campusTestDB(t)
	m := &Module{db: db, mdm: testMDM{}}
	repo := storage.NewRegistrationStorage(db)
	duties := service.NewRegistrationService(repo)
	c := grpc.NewRegistrationController(duties, m, m)
	ctx := auth.WithUser(t.Context(), &auth.User{UUID: "known", Permissions: []string{"dormitory.register", "dormitory.manage", "dormitory.view", "dormitory.edit"}})
	ctx = identity.With(ctx, &mdm.UserFetchByUUIDResponse{User: &md.User{Id: 42, Uuid: "known"}})
	save := func(building en.UserDormitoryBuilding, room string, confirm bool, want connect.Code) {
		t.Helper()
		_, err := m.ResidenceSave(ctx, connect.NewRequest(&p.ResidenceRequest{Residence: &md.Dormitory{UserId: 42, Building: building, Room: room}, ConfirmEviction: confirm}))
		if want == 0 && err != nil || want != 0 && connect.CodeOf(err) != want {
			t.Fatalf("save residence %v/%s: %v, want %v", building, room, err, want)
		}
	}
	fetch := func(req *d.RegistrationFetchRequest, want int) []*d.RegistrationView {
		t.Helper()
		rows, err := c.RegistrationFetch(ctx, connect.NewRequest(req))
		if err != nil || len(rows.Msg.Registrations) != want {
			t.Fatalf("fetch %v: got %v, %v, want %d", req, rows, err, want)
		}
		return rows.Msg.Registrations
	}
	now := time.Now()
	next, _ := service.NextDutyMonthRange(now)
	date := timestamppb.New(next)
	later := timestamppb.New(next.AddDate(0, 0, 1))
	save(2, "305", false, connect.CodeFailedPrecondition)
	if err := db.Exec("UPDATE campus_duty_settings SET enabled = true WHERE building = 2").Error; err != nil {
		t.Fatal(err)
	}
	save(2, "305", false, 0)
	user := &md.User{Id: 42, LastName: "Жилец"}
	directory := &Module{db: db, mdm: enrollmentDirectory{rows: []*mdm.StudentWithUser{
		{User: user, Student: &md.Student{Id: 1, UserId: 42, Group: "11301", Status: en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}},
		{User: user, Student: &md.Student{Id: 2, UserId: 42, Group: "11302", Status: en.UserStudentStatus_USER_STUDENT_STATUS_RESTORED}},
	}}}
	for query, group := range map[string]string{"Жилец": "11302", "11301": "11301"} {
		users, err := directory.MDMUsersFullSearch(ctx, query)
		if err != nil || len(users) != 1 || users[0].Student.Group != group || users[0].Dormitory.GetRoom() != "305" {
			t.Fatalf("search %s: %v, %v", query, users, err)
		}
	}
	if err := db.Exec("UPDATE campus_duty_settings SET enabled = false WHERE building = 2").Error; err != nil {
		t.Fatal(err)
	}
	save(3, "401", false, connect.CodeFailedPrecondition)
	if _, err := duties.AdminCreate(ctx, 42, next); !errors.Is(err, utils.ErrDutyDisabled) {
		t.Fatalf("disabled: %v", err)
	}
	if err := db.Exec("UPDATE campus_duty_settings SET enabled = true WHERE building = 2").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := duties.AdminCreate(ctx, 42, now.AddDate(0, 0, -3)); err != nil {
		t.Fatal(err)
	}
	created, err := c.RegistrationCreate(ctx, connect.NewRequest(&d.RegistrationCreateRequest{DutyDate: date}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = c.RegistrationCreate(ctx, connect.NewRequest(&d.RegistrationCreateRequest{DutyDate: later})); connect.CodeOf(err) != connect.CodeAlreadyExists || !errors.Is(err, utils.ErrDutyMonthTaken) {
		t.Fatalf("second self-booking: %v", err)
	}
	if _, err = c.RegistrationAdminCreate(ctx, connect.NewRequest(&d.RegistrationAdminCreateRequest{UserId: 42, DutyDate: later})); err != nil {
		t.Fatal(err)
	}
	fetch(&d.RegistrationFetchRequest{}, 3)
	fetch(&d.RegistrationFetchRequest{IncludeAll: true}, 3)
	fetch(&d.RegistrationFetchRequest{StartDate: date}, 2)
	fetch(&d.RegistrationFetchRequest{EndDate: date}, 2)
	if err := repo.SaveResidence(ctx, 43, 3, 404, false); err != nil {
		t.Fatal(err)
	}
	if _, err = duties.AdminCreate(ctx, 43, later.AsTime()); err != nil {
		t.Fatal(err)
	}
	save(3, "401", false, connect.CodeAlreadyExists)
	rooms, err := m.MDMDormitoriesByUserIDs(ctx, []int64{42})
	if err != nil || len(rooms) != 1 || rooms[0].Room != "305" {
		t.Fatalf("move not rolled back: %v %v", rooms, err)
	}
	for _, v := range fetch(&d.RegistrationFetchRequest{}, 3) {
		if v.Dormitory.Room != "305" {
			t.Fatalf("partial move: %v", v)
		}
	}
	save(3, "509", false, 0)
	rows := fetch(&d.RegistrationFetchRequest{}, 3)
	if rows[0].Dormitory.Room != "305" || rows[1].Dormitory.Room != "509" || rows[2].Dormitory.Room != "509" {
		t.Fatalf("wrong snapshots: %v", rows)
	}
	calendar, err := c.RegistrationCalendar(ctx, connect.NewRequest(&d.RegistrationCalendarRequest{}))
	if err != nil || len(calendar.Msg.Slots) != 3 || calendar.Msg.Slots[0].Room != 509 || calendar.Msg.Slots[0].Floor != 5 || calendar.Msg.Slots[0].Building != 3 {
		t.Fatalf("calendar after move: %v %v", calendar, err)
	}
	if _, err = c.RegistrationEdit(ctx, connect.NewRequest(&d.RegistrationEditRequest{Id: created.Msg.Id, DutyDate: later})); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("edit conflict: %v", err)
	}
	today := now.UTC().Add(10 * time.Hour)
	if _, err := duties.AdminCreate(ctx, 42, today); err != nil {
		t.Fatal(err)
	}
	save(0, "", false, connect.CodeFailedPrecondition)
	fetch(&d.RegistrationFetchRequest{}, 4)
	save(0, "", true, 0)
	if remaining := fetch(&d.RegistrationFetchRequest{}, 1); remaining[0].Dormitory.Building != 2 || remaining[0].Dormitory.Room != "305" {
		t.Fatalf("history after eviction: %v", remaining)
	}
	if _, err = duties.AdminCreate(ctx, 42, next); !errors.Is(err, utils.ErrStudentNotFound) {
		t.Fatalf("registration after eviction: %v", err)
	}
	if err := repo.SaveResidence(ctx, 43, 3, 509, false); err != nil {
		t.Fatalf("slot not released: %v", err)
	}
}

func TestFormerStudentResidenceSearch(t *testing.T) {
	db := campusTestDB(t)
	ctx := t.Context()
	m := &Module{db: db, mdm: enrollmentDirectory{rows: []*mdm.StudentWithUser{
		{User: &md.User{Id: 42, LastName: "Жилец"}, Student: &md.Student{Id: 1, UserId: 42, Status: en.UserStudentStatus_USER_STUDENT_STATUS_EXPELLED}},
		{User: &md.User{Id: 43, LastName: "Жилец"}, Student: &md.Student{Id: 2, UserId: 43, Status: en.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED}},
	}}}
	repo := storage.NewRegistrationStorage(db)
	if err := repo.SaveResidence(ctx, 42, 3, 305, false); err != nil {
		t.Fatal(err)
	}
	users, err := m.MDMUsersFullSearch(ctx, "Жилец")
	if err != nil || len(users) != 1 || users[0].User.Id != 42 || users[0].Dormitory.GetRoom() != "305" {
		t.Fatalf("resident search: %v, %v", users, err)
	}
	if rows, err := m.search(ctx, &p.StudentsRequest{}); err != nil || len(rows) != 0 {
		t.Fatalf("inactive students returned to roster: %v, %v", rows, err)
	}
	if err := repo.SaveResidence(ctx, 42, 0, 0, true); err != nil {
		t.Fatal(err)
	}
	if rows, err := m.MDMUsersFullSearch(ctx, "Жилец"); err != nil || len(rows) != 0 {
		t.Fatalf("evicted resident returned: %v, %v", rows, err)
	}
}

func TestDutyConcurrentBookings(t *testing.T) {
	db := campusTestDB(t)
	var schema string
	if err := db.Raw("SELECT current_schema()").Row().Scan(&schema); err != nil {
		t.Fatal(err)
	}
	other, err := gorm.Open(postgres.Open(os.Getenv("CAMPUS_TEST_DSN")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := other.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	pool.SetMaxOpenConns(1)
	if err := other.Exec("SELECT set_config('search_path', ?, false)", schema).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	if err := db.Exec("UPDATE campus_duty_settings SET enabled = true WHERE building = 2").Error; err != nil {
		t.Fatal(err)
	}
	repo := storage.NewRegistrationStorage(db)
	for _, id := range []int64{1, 2, 3} {
		if err := repo.SaveResidence(ctx, id, 2, 300+int32(id), false); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	date, _ := service.NextDutyMonthRange(now)
	race := func(uid, otherID int64, day1, day2 time.Time, want error) {
		t.Helper()
		start := make(chan struct{})
		results := make(chan error, 2)
		book := func(conn *gorm.DB, id int64, dt time.Time) {
			<-start
			_, err := service.NewRegistrationService(storage.NewRegistrationStorage(conn)).Create(ctx, id, dt, now)
			results <- err
		}
		go book(db, uid, day1)
		go book(other, otherID, day2)
		close(start)
		x, y := <-results, <-results
		if x != nil && y != nil || !errors.Is(x, want) && !errors.Is(y, want) {
			t.Fatalf("concurrent bookings: got %v and %v, want one success and %v", x, y, want)
		}
	}
	race(1, 2, date, date, utils.ErrDutySlotTaken)
	race(3, 3, date.AddDate(0, 0, 1), date.AddDate(0, 0, 2), utils.ErrDutyMonthTaken)
}

func TestDutyMigration(t *testing.T) {
	db := campusMigratedDB(t, 20261215120000)
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sql := func(query string) {
		t.Helper()
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	const dir = "migrations/infrastructure"
	const version = 20261215130000
	sql("INSERT INTO campus_residences(user_id,building,room) VALUES(7,2,'307')")
	sql("INSERT INTO dormitory_registrations(user_id,duty_date) VALUES(7,DATE '2100-01-03'),(7,DATE '2100-01-04'),(7,DATE '2020-01-02')")
	if err = goose.UpTo(pool, dir, version); err == nil || !strings.Contains(err.Error(), "повторные дежурства") {
		t.Fatalf("duplicate duties: %v", err)
	}
	sql("UPDATE dormitory_registrations SET duty_date=DATE '2100-02-04' WHERE duty_date=DATE '2100-01-04'")
	if err = goose.UpTo(pool, dir, version); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = db.Raw("SELECT count(*) FROM dormitory_registrations WHERE building=2 AND floor=3 AND room=307 AND NOT by_admin").Row().Scan(&count); err != nil || count != 2 {
		t.Fatalf("snapshots %d: %v", count, err)
	}
	duties := service.NewRegistrationService(storage.NewRegistrationStorage(db))
	past := time.Date(2020, 1, 2, 0, 0, 0, 0, time.UTC)
	rows, err := duties.Fetch(t.Context(), nil, &past, &past)
	if err != nil || len(rows) != 1 || rows[0].Room != 0 {
		t.Fatalf("historical address before edit: %v, %v", rows, err)
	}
	if _, err = duties.Edit(t.Context(), rows[0].ID, past.AddDate(0, 0, 1)); !errors.Is(err, utils.ErrDutyRoomUnknown) {
		t.Fatalf("rescheduled duty with unknown historical address: %v", err)
	}
	if err = goose.Down(pool, dir); err != nil {
		t.Fatal(err)
	}
	sql("INSERT INTO dormitory_registrations(user_id,duty_date) VALUES(7,DATE '2100-03-03')")
	if err = goose.UpTo(pool, dir, version); err != nil {
		t.Fatal(err)
	}
}

func TestHistoricalDutyDateEdit(t *testing.T) {
	db := campusTestDB(t)
	ctx := t.Context()
	repo := storage.NewRegistrationStorage(db)
	duties := service.NewRegistrationService(repo)
	date := time.Date(2020, 3, 5, 0, 0, 0, 0, time.UTC)
	if err := repo.SaveResidence(ctx, 42, 3, 305, false); err != nil {
		t.Fatal(err)
	}
	duty, err := duties.AdminCreate(ctx, 42, date)
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.SaveResidence(ctx, 42, 4, 501, false); err != nil {
		t.Fatal(err)
	}
	edit := func(day time.Time, building, room int32) {
		t.Helper()
		if _, err := duties.Edit(ctx, duty.ID, day); err != nil {
			t.Fatal(err)
		}
		saved, err := duties.ByID(ctx, duty.ID)
		if err != nil || saved.Building != building || saved.Room != room || saved.Floor != room/100 || !saved.DutyDate.Equal(day) {
			t.Fatalf("snapshot on %s: %+v, %v", day, saved, err)
		}
	}
	edit(date, 3, 305)
	edit(date.AddDate(0, 0, 1), 3, 305)
	if err = repo.SaveResidence(ctx, 42, 0, 0, true); err != nil {
		t.Fatal(err)
	}
	edit(date.AddDate(0, 0, 2), 3, 305)
	next, _ := service.NextDutyMonthRange(time.Now())
	if _, err = duties.Edit(ctx, duty.ID, next); !errors.Is(err, utils.ErrStudentNotFound) {
		t.Fatalf("rescheduled after eviction: %v", err)
	}
	if err = repo.SaveResidence(ctx, 42, 4, 501, false); err != nil {
		t.Fatal(err)
	}
	edit(next, 4, 501)
}

type formerResidentMDM struct {
	directoryStub
	code connect.Code
}

func (m formerResidentMDM) UserFetchByID(context.Context, *connect.Request[mdm.UserFetchByIDRequest]) (*connect.Response[mdm.UserFetchByIDResponse], error) {
	return nil, connect.NewError(m.code, errors.New("profile lookup"))
}

func TestDutyHistoryMissingResident(t *testing.T) {
	db := campusTestDB(t)
	m := &Module{db: db, mdm: formerResidentMDM{code: connect.CodeNotFound}}
	duties := service.NewRegistrationService(storage.NewRegistrationStorage(db))
	c := grpc.NewRegistrationController(duties, m, m)
	ctx := auth.WithUser(t.Context(), &auth.User{UUID: "known", Permissions: []string{"dormitory.view"}})
	ctx = identity.With(ctx, &mdm.UserFetchByUUIDResponse{User: &md.User{Id: 42, Uuid: "known"}})
	request := connect.NewRequest(&d.RegistrationFetchRequest{IncludeAll: true})
	for i := 1; i <= 2; i++ {
		if err := db.Exec("INSERT INTO dormitory_registrations(user_id,building,room,floor,duty_date) VALUES(7,3,305,3,CURRENT_DATE - ?::integer)", i).Error; err != nil {
			t.Fatal(err)
		}
		result, err := c.RegistrationFetch(ctx, request)
		if err != nil || len(result.Msg.Registrations) != i || result.Msg.Registrations[0].Dormitory.Room != "305" || result.Msg.Registrations[0].UserDisplayName != "" {
			t.Fatalf("former resident history: %v, %v", result, err)
		}
	}
	m.mdm = formerResidentMDM{code: connect.CodeUnavailable}
	if _, err := c.RegistrationFetch(ctx, request); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("MDM error swallowed: %v", err)
	}
}
