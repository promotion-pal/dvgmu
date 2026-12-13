package grpc_test

import (
	"crypto/rand"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDepartmentMakeupSeries(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	req := &rpc.DepartmentMakeupRequest{
		DepartmentId: plannerDepartment, TermId: item.TermId, InstructorId: "teacher", RoomId: "b",
		StartWeek: 2, Weekday: 1, Hours: 2, StartMinute: 620, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY,
	}
	for _, user := range []string{"foreign-head", "teacher", "student", "scheduler"} {
		if _, err := client.DepartmentMakeup(ctx, signed(req, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("makeup by %s: %v", user, err)
		}
	}
	for _, change := range []func(*rpc.DepartmentMakeupRequest){
		func(r *rpc.DepartmentMakeupRequest) { r.InstructorId = "teacher-2" },
		func(r *rpc.DepartmentMakeupRequest) { r.RoomId = "foreign" },
		func(r *rpc.DepartmentMakeupRequest) { r.TermId = "missing" },
		func(r *rpc.DepartmentMakeupRequest) { r.StartWeek = 4; r.Recurrence = enums.Recurrence_RECURRENCE_ODD },
		func(r *rpc.DepartmentMakeupRequest) { r.StartWeek = 0 },
		func(r *rpc.DepartmentMakeupRequest) { r.StartWeek = 5 },
		func(r *rpc.DepartmentMakeupRequest) { r.Weekday = 7 },
		func(r *rpc.DepartmentMakeupRequest) { r.Hours = 6 },
		func(r *rpc.DepartmentMakeupRequest) { r.StartMinute = 1300 },
	} {
		changeReq := proto.CloneOf(req)
		change(changeReq)
		if _, err := client.DepartmentMakeup(ctx, signed(changeReq, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid makeup: %v, %v", changeReq, err)
		}
	}
	preview := func(recurrence enums.Recurrence) *rpc.DepartmentMakeupResponse {
		t.Helper()
		req.Recurrence, req.Confirmation = recurrence, ""
		res, err := client.DepartmentMakeup(ctx, signed(req, as("head")))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	if even := preview(enums.Recurrence_RECURRENCE_EVEN); len(even.Days) != 2 || even.Days[0].Week != 2 ||
		even.Days[1].Week != 4 || even.Days[1].Blocker == "" || even.DurationMinutes != 100 || even.Confirmation == "" {
		t.Fatalf("even weeks and booking: %v", even)
	}
	if odd := preview(enums.Recurrence_RECURRENCE_ODD); len(odd.Days) != 1 || odd.Days[0].Date != "2026-12-14" {
		t.Fatalf("odd weeks from second week: %v", odd)
	}
	if err := db.Exec("INSERT INTO holidays VALUES ('2026-12-14', 'Выходной')").Error; err != nil {
		t.Fatal(err)
	}
	weekly := preview(enums.Recurrence_RECURRENCE_WEEKLY)
	if len(weekly.Days) != 3 || weekly.Days[0].Blocker != "" || weekly.Days[1].Blocker == "" || weekly.Days[2].Blocker == "" {
		t.Fatalf("holiday and booking: %v", weekly)
	}
	req.Confirmation = weekly.Confirmation
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("duplicate confirmation: %v", err)
	}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: []*pb.Audience{{Group: "402", Course: 4}}, InstructorId: req.InstructorId,
		RoomId: "a", Date: weekly.Days[0].Date, StartMinute: &req.StartMinute, DurationMinutes: 45,
	}}, as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("draft overlapping instructor makeup: %v", err)
	}
	req.RoomId = "a"
	if blocked := preview(enums.Recurrence_RECURRENCE_EVEN); blocked.Days[0].Blocker == "" {
		t.Fatalf("occupied instructor: %v", blocked)
	}
	board, err := client.DepartmentBoardFetch(ctx, signed(&rpc.DepartmentBoardFetchRequest{
		DepartmentId: plannerDepartment, TermId: item.TermId, MinBreak: 10, MakeupsOnly: true,
	}, as("head")))
	if err != nil || len(board.Msg.Makeups) != 1 || len(board.Msg.AcademicDurations) != 5 || len(board.Msg.Rooms) != 2 ||
		board.Msg.Makeups[0].InstructorName != "Иванов Михаил" || board.Msg.Makeups[0].Details.Date != "2026-12-07" {
		t.Fatalf("makeup board: %v, %v", board, err)
	}
	archive, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: "2026-12-07"},
	}, as("student")))
	if err != nil || len(archive.Msg.Events)+len(archive.Msg.Rooms) != 0 {
		t.Fatalf("public disclosure: %v, %v", archive, err)
	}
}

func TestMakeupAvailabilityAndPersonalCalendar(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, _ := plannerFixtureWithDB(t, db, testDirectory{sharedTeaching: true})
	store := storage.New(db)
	first := time.Date(time.Now().Year()+2, 9, 1, 0, 0, 0, 0, time.UTC)
	first = first.AddDate(0, 0, (8-int(first.Weekday()))%7)
	if err := db.Create(&models.Term{ID: "next", Name: "Семестр", DateFrom: first.AddDate(0, 0, 1), DateTo: first.AddDate(0, 0, 21)}).Error; err != nil {
		t.Fatal(err)
	}
	lesson := func(group string, offset int, minute int32) models.Event {
		return models.Event{
			ID: rand.Text(), Revision: 1, Status: enums.EventStatus_EVENT_STATUS_PUBLISHED, Type: enums.EventType_EVENT_TYPE_CLASS,
			TermID: "next", SubjectID: "subject", InstructorID: "teacher-2", AuthorID: "head",
			Audiences: []models.Audience{{Group: group, Course: 3}}, RoomID: new("a"),
			Date: new(first.AddDate(0, 0, offset)), StartMinute: &minute, DurationMinutes: 45,
		}
	}
	joint := lesson("301", 1, 510)
	joint.OtherInstructors = []string{"teacher"}
	draft := lesson("402", 2, 510)
	draft.InstructorID, draft.Status = "teacher", enums.EventStatus_EVENT_STATUS_DRAFT
	if err := store.InsertEvents(ctx, []models.Event{joint, draft, lesson("301", 7, 720), lesson("501", 7, 620)}); err != nil {
		t.Fatal(err)
	}
	req := &rpc.DepartmentMakeupRequest{
		DepartmentId: plannerDepartment, TermId: "next", InstructorId: "teacher", RoomId: "b",
		StartWeek: 1, Weekday: 1, Hours: 2, StartMinute: 620, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY,
	}
	check, err := client.DepartmentMakeup(ctx, signed(req, as("head")))
	if err != nil || !slices.Equal(check.Msg.Groups, []string{"301", "402"}) || len(check.Msg.Days) != 3 ||
		check.Msg.Days[0].Week != 2 || len(check.Msg.Days[0].BusyGroups) != 0 {
		t.Fatalf("groups, partial first week, adjacent lesson: %v, %v", check, err)
	}
	if err := store.InsertEvents(ctx, []models.Event{lesson("301", 7, 715), lesson("402", 14, 640)}); err != nil {
		t.Fatal(err)
	}
	req.Confirmation = check.Msg.Confirmation
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted stale preview: %v", err)
	}
	req.Confirmation = ""
	check, err = client.DepartmentMakeup(ctx, signed(req, as("head")))
	if err != nil || !slices.Equal(check.Msg.Days[0].BusyGroups, []string{"301"}) || !slices.Equal(check.Msg.Days[1].BusyGroups, []string{"402"}) {
		t.Fatalf("group overlaps by date: %v, %v", check, err)
	}
	req.Confirmation = check.Msg.Confirmation
	if _, err := client.DepartmentMakeup(ctx, signed(req, as("head"))); err != nil {
		t.Fatal(err)
	}
	filter := &pb.ScheduleFilter{DateFrom: first.AddDate(0, 0, 7).Format(time.DateOnly), Type: enums.EventType_EVENT_TYPE_MAKEUP}
	for _, user := range []string{"teacher", "teacher-2", "student"} {
		res, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, Personal: true}, as(user)))
		if err != nil || user == "teacher" && len(res.Msg.Events) != 1 || user != "teacher" && len(res.Msg.Events) != 0 {
			t.Fatalf("personal calendar for %s: %v, %v", user, res, err)
		}
	}
	upcoming := &rpc.ScheduleFetchRequest{UpcomingMakeups: true}
	if _, err := client.ScheduleFetch(ctx, signed(upcoming, as("teacher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student tab by teacher: %v", err)
	}
	res, err := client.ScheduleFetch(ctx, signed(upcoming, as("student-2")))
	if err != nil || len(res.Msg.UpcomingMakeups) != 3 {
		t.Fatalf("student tab: %v, %v", res, err)
	}
	days := res.Msg.UpcomingMakeups
	if days[0].InstructorName != "teacher" || days[0].Subject.Name != "Отработка" || days[0].Room.Id != "b" || days[0].SeriesId == "" ||
		days[0].SeriesId != days[1].SeriesId || len(days[0].AssignmentWarnings) != 1 || len(days[1].AssignmentWarnings) != 0 {
		t.Fatalf("student makeup details: %v", days)
	}
	both, err := client.ScheduleFetch(ctx, signed(upcoming, as("student")))
	if err != nil || len(both.Msg.UpcomingMakeups) != 3 || len(both.Msg.UpcomingMakeups[1].AssignmentWarnings) != 1 {
		t.Fatalf("student with both groups: %v, %v", both, err)
	}
	if err := db.Model(&joint).Update("status", enums.EventStatus_EVENT_STATUS_DRAFT).Error; err != nil {
		t.Fatal(err)
	}
	res, err = client.ScheduleFetch(ctx, signed(upcoming, as("student-2")))
	if err != nil || len(res.Msg.UpcomingMakeups) != 0 {
		t.Fatalf("student saw makeup through draft: %v, %v", res, err)
	}
}
