package grpc_test

import (
	"context"
	"crypto/rand"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestCompactOfficeCalendar(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	store := storage.New(db)
	svc := service.New(store, time.UTC, nil)
	site := &pb.Site{Id: "site", Name: "Корпус", Address: "Адрес", MeetingPoint: "Вход"}
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: "2026-12-01", DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{site},
		Rooms:    []*pb.Room{{Id: "room", Site: site, Name: "Аудитория", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
		Holidays: []*pb.Holiday{{Date: "2026-12-09", Name: "Праздник"}, {Date: "2026-12-16", Name: "Праздник"}},
	}); err != nil {
		t.Fatal(err)
	}
	lessonID, transferID, nextTransferID, draftID := rand.Text(), rand.Text(), rand.Text(), rand.Text()
	for _, row := range []struct {
		id    string
		day   int
		draft bool
	}{{lessonID, 8, false}, {transferID, 9, false}, {nextTransferID, 16, false}, {draftID, 10, true}} {
		status := scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
		if row.draft {
			status = scheduleenum.EventStatus_EVENT_STATUS_DRAFT
		}
		if err := store.InsertEvents(ctx, []models.Event{{
			ID: row.id, Revision: 5, Status: status, TermID: "term", SubjectID: "subject",
			Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, Audiences: []models.Audience{{Group: "301", Course: 3}},
			InstructorID: "teacher", Date: new(time.Date(2026, 12, row.day, 0, 0, 0, 0, time.UTC)), StartMinute: new(int32(540)),
			DurationMinutes: 45, RoomID: new("room"), MeetingPoint: "Кабинет", ExpectedAttendance: 20,
		}}); err != nil {
			t.Fatal(err)
		}
	}
	token := rand.Text()
	client, _ := startScheduleServer(t, db, testDirectory{}, token)
	as := headersFor(token)
	filter := &pb.ScheduleFilter{DateFrom: "2026-12-07", DateTo: "2026-12-12"}
	full, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, IncludeDrafts: true}, as("scheduler")))
	if err != nil || len(full.Msg.GetTransfers()) != 2 || len(full.Msg.GetEvents()) != 2 || full.Msg.GetCompactCalendar() {
		t.Fatalf("full calendar: %v, %v", full, err)
	}
	getCalendar := func(user string, filter *pb.ScheduleFilter, byGroup bool) *rpc.ScheduleFetchResponse {
		t.Helper()
		result, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
			Filter: filter, IncludeDrafts: true, CompactCalendar: true, TransfersInRange: true, ByGroup: byGroup,
		}, as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg
	}
	compact := getCalendar("scheduler", filter, false)
	if !compact.GetCompactCalendar() || len(compact.GetEvents()) != 2 || len(compact.GetTransfers()) != 1 || compact.Transfers[0].Id != transferID {
		t.Fatalf("compact calendar: %v", compact)
	}
	summary, lesson := compact.Events[0], full.Msg.Events[0]
	if summary.GetId() != lessonID || !proto.Equal(summary.GetSubject(), lesson.GetSubject()) ||
		summary.GetRoom().GetName() != "Аудитория" || summary.GetRoom().GetSite().GetName() != "Корпус" ||
		summary.GetDetails().GetTermId() != "" || summary.GetDetails().GetMeetingPoint() != "" ||
		summary.GetRoom().GetSite().GetAddress() != "" || summary.GetRoom().GetCapacity() != 0 ||
		summary.GetInstructorName() != lesson.GetInstructorName() {
		t.Fatalf("compact event: %v", summary)
	}
	for _, event := range append(full.Msg.Events, full.Msg.Transfers...) {
		response, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: event.Id}, as("scheduler")))
		if err != nil || !proto.Equal(response.Msg.GetEvent(), event) {
			t.Fatalf("detail %s: %v, %v; want %v", event.Id, response, err, event)
		}
	}
	for _, user := range []string{"student", "teacher", "reviewer", "head"} {
		if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: draftID}, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("detail access for %s: %v", user, err)
		}
	}
	if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: rand.Text()}, as("scheduler"))); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("missing event: %v", err)
	}
	for _, tt := range []struct {
		user    string
		byGroup bool
		set     func(*pb.ScheduleFilter)
	}{
		{"student", false, nil},
		{"teacher", false, nil},
		{"student", true, func(f *pb.ScheduleFilter) { f.Group = "301" }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.Group = "301" }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.Audiences = []*pb.Audience{{Group: "301"}} }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.Course = 3 }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.SiteId = "site" }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.RoomId = "room" }},
		{"scheduler", false, func(f *pb.ScheduleFilter) { f.RoomIds = []string{"room"} }},
	} {
		query := proto.CloneOf(filter)
		if tt.set != nil {
			tt.set(query)
		}
		result := getCalendar(tt.user, query, tt.byGroup)
		if result.CompactCalendar || len(result.Events) == 0 || !proto.Equal(result.Events[0], lesson) {
			t.Fatalf("full event for %s (%v): %v", tt.user, query, result)
		}
	}
}

func TestPersonalUpcomingMoves(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	store := storage.New(db)
	location, err := time.LoadLocation("Asia/Vladivostok")
	if err != nil {
		t.Fatal(err)
	}
	schedule := service.New(store, location, nil)
	today, err := time.Parse(time.DateOnly, time.Now().In(location).Format(time.DateOnly))
	if err != nil {
		t.Fatal(err)
	}
	day := func(offset int) time.Time { return today.AddDate(0, 0, offset) }
	site := &pb.Site{Id: "main", Name: "Корпус", Address: "Адрес"}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{
		Terms: []*pb.Term{
			{Id: "term", Name: "Текущий семестр", DateFrom: day(-30).Format(time.DateOnly), DateTo: day(90).Format(time.DateOnly)},
			{Id: "later", Name: "Будущий семестр", DateFrom: day(380).Format(time.DateOnly), DateTo: day(430).Format(time.DateOnly)},
		},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{site},
		Rooms:    []*pb.Room{{Id: "room", Site: site, Name: "Аудитория", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
		Holidays: []*pb.Holiday{{Date: day(6).Format(time.DateOnly), Name: "Праздник"}},
	}); err != nil {
		t.Fatal(err)
	}
	if ok, err := store.AssignSubgroup(ctx, models.SubgroupMembership{
		StudentID: "student", Group: "301", Subgroup: "1", DateFrom: day(-1), DateTo: today,
	}); err != nil || !ok {
		t.Fatalf("assign subgroup: %v %v", ok, err)
	}

	const (
		published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
		cancelled = scheduleenum.EventStatus_EVENT_STATUS_CANCELLED
		approved  = scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED
		pending   = scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING
	)
	dates := make(map[string]time.Time)
	for _, row := range []struct {
		id, term, group, subgroup, instructor string
		offset                                int
		status                                scheduleenum.EventStatus
		move                                  scheduleenum.ChangeStatus
	}{
		{"past", "term", "301", "", "teacher", -1, published, approved},
		{"past-cancelled", "term", "301", "", "teacher", -1, cancelled, 0},
		{"today", "term", "301", "1", "teacher", 0, published, approved},
		{"teacher-only", "term", "402", "", "teacher", 1, published, approved},
		{"expired-subgroup", "term", "301", "1", "other", 2, published, approved},
		{"cancelled", "term", "301", "", "teacher", 3, cancelled, approved},
		{"pending", "term", "301", "", "teacher", 4, published, pending},
		{"regular", "term", "301", "", "teacher", 5, published, 0},
		{"holiday", "term", "301", "", "teacher", 6, published, approved},
		{"holiday-cancelled", "term", "301", "", "teacher", 6, cancelled, 0},
		{"other-group-cancelled", "term", "402", "", "teacher", 7, cancelled, 0},
		{"expired-subgroup-cancelled", "term", "301", "1", "teacher", 8, cancelled, 0},
		{"future", "later", "301", "", "other", 400, published, approved},
		{"sunday", "term", "301", "", "teacher", (7 - int(today.Weekday())) % 7, published, approved},
	} {
		dates[row.id] = day(row.offset)
		event := models.Event{
			ID: row.id, Revision: 2, Status: row.status, TermID: row.term, SubjectID: "subject",
			Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, Audiences: []models.Audience{{Group: row.group, Subgroup: row.subgroup, Course: 3}},
			InstructorID: row.instructor, Date: new(day(row.offset)), StartMinute: new(int32(540)), DurationMinutes: 45, RoomID: new("room"),
			ChangeType: scheduleenum.ChangeType_CHANGE_TYPE_ROOM, AuthorID: "publisher",
		}
		if err := store.InsertEvents(ctx, []models.Event{event}); err != nil {
			t.Fatal(err)
		}
		if row.move != 0 {
			before := event
			before.StartMinute = new(int32(480))
			if err := store.InsertChange(ctx, &models.Change{
				ID: row.id + "-move", EventID: new(row.id), EventRevision: 1, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE,
				Status: row.move, Before: before, After: event, Reason: "Изменилось время", AuthorID: "publisher", SubmittedAt: time.Now(),
			}); err != nil {
				t.Fatal(err)
			}
		}
	}

	teacherMoves := []string{"today", "teacher-only", "cancelled", "holiday-cancelled", "other-group-cancelled", "expired-subgroup-cancelled"}
	input := &rpc.ScheduleFetchRequest{UpcomingMoves: true, IncludeDrafts: true, ByGroup: true,
		Filter: &pb.ScheduleFilter{Group: "402", DateFrom: day(-1).Format(time.DateOnly)}}
	for _, row := range []struct {
		actor service.Actor
		want  []string
	}{
		{service.Actor{ID: "student", Student: true, Groups: []string{"301"}}, []string{"today", "cancelled", "holiday-cancelled", "future"}},
		{service.Actor{ID: "teacher", Teacher: true}, slices.Clone(teacherMoves)},
		{service.Actor{ID: "teacher", Teacher: true, CanPublish: true}, teacherMoves},
		{service.Actor{ID: "unassigned", Teacher: true}, nil},
	} {
		result, err := schedule.Schedule(ctx, input, row.actor)
		if err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, event := range result.UpcomingMoves {
			ids = append(ids, event.Id)
			if strings.HasSuffix(event.Id, "cancelled") && (event.Status != cancelled || event.Details.Date != dates[event.Id].Format(time.DateOnly) ||
				event.Details.GetStartMinute() != 540 || event.Details.DurationMinutes != 45) {
				t.Fatalf("%s lost the cancellation or its original time: %v", row.actor.ID, event)
			}
		}
		want := slices.DeleteFunc(row.want, func(id string) bool { return dates[id].Weekday() == time.Sunday })
		if !slices.Equal(ids, want) || len(result.Events) != 0 || len(result.Transfers) != 0 {
			t.Fatalf("%s upcoming moves: %v; want %v", row.actor.ID, result, want)
		}
	}
	if _, err := schedule.Schedule(ctx, input, service.Actor{CanPublish: true}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("staff without a personal calendar: %v", err)
	}
}

func TestSundayScheduling(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	schedule := service.New(storage.New(db), time.UTC, func(context.Context) ([]service.Group, error) {
		return []service.Group{{Code: "301", Course: 3, Count: 20}}, nil
	}, "term")
	actor := service.Actor{ID: "editor", CanEdit: true, CanPublish: true, CanReviewChanges: true}
	const saturday, sunday = "2026-12-05", "2026-12-06"
	site := &pb.Site{Id: "site", Name: "Корпус", Address: "Адрес"}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: saturday, DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{site},
		Rooms:    []*pb.Room{{Id: "room", Site: site, Name: "Аудитория", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
	}); err != nil {
		t.Fatal(err)
	}
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_CONSULTATION,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher", RoomId: "room",
		Date: sunday, DurationMinutes: 90, ExpectedAttendance: 20,
	}
	if _, err := schedule.Save(ctx, &rpc.EventSaveRequest{Details: details}, actor); connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "воскресенье") {
		t.Fatalf("save a Sunday event without a start time: %v", err)
	}
	details.Date, details.StartMinute = saturday, new(int32(540))
	series := &pb.Series{DateTo: sunday, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY, Slots: []*pb.WeeklySlot{
		{Weekday: 6, StartMinute: 540, DurationMinutes: 90}, {Weekday: 7, StartMinute: 540, DurationMinutes: 90},
	}}
	if _, err := schedule.Save(ctx, &rpc.EventSaveRequest{Details: details, Series: series}, actor); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "воскресенье") {
		t.Fatalf("save a series containing Sunday: %v", err)
	}
	drafts, err := schedule.Save(ctx, &rpc.EventSaveRequest{Details: details}, actor)
	if err != nil || len(drafts) != 1 {
		t.Fatalf("save on Saturday: %v, %v", drafts, err)
	}
	hasSundayIssue := func(issues []*pb.Issue) bool {
		return slices.ContainsFunc(issues, func(issue *pb.Issue) bool { return strings.Contains(issue.Message, "воскресенье") })
	}
	publish := &rpc.EventPublishRequest{Id: drafts[0].Id, Revision: drafts[0].Revision}
	setStoredDate := func(date string) {
		t.Helper()
		if err := db.Model(&models.Event{}).Where("id = ?", publish.Id).Update("date", date).Error; err != nil {
			t.Fatal(err)
		}
	}
	setStoredDate(sunday)
	result, err := schedule.Publish(ctx, publish)
	if err != nil || len(result.GetEvents()) != 0 || !hasSundayIssue(result.GetIssues()) {
		t.Fatalf("publish a pre-existing Sunday draft: %v, %v", result, err)
	}
	setStoredDate(saturday)
	result, err = schedule.Publish(ctx, publish)
	if err != nil || len(result.GetEvents()) != 1 {
		t.Fatalf("publish on Saturday: %v, %v", result, err)
	}
	event := result.Events[0]
	moved, err := schedule.MoveEvent(ctx, &rpc.EventMoveRequest{
		EventId: event.Id, Revision: event.Revision, Date: sunday, StartMinute: details.StartMinute, RoomId: details.RoomId, Reason: "Перенос",
	}, actor)
	if err != nil || moved.GetEvent() != nil || !hasSundayIssue(moved.GetIssues()) {
		t.Fatalf("move to Sunday: %v, %v", moved, err)
	}
	change, err := schedule.CreateChange(ctx, &rpc.ChangeCreateRequest{
		EventId: event.Id, Revision: event.Revision, Date: sunday, StartMinute: details.StartMinute,
		Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Reason: "Перенос",
	}, actor, nil)
	if err != nil || change.GetChange() != nil || !hasSundayIssue(change.GetIssues()) {
		t.Fatalf("request a move to Sunday: %v, %v", change, err)
	}
	slots, err := schedule.Slots(ctx, &rpc.SlotsFetchRequest{Details: details, DateFrom: sunday, DateTo: sunday}, true)
	if err != nil || len(slots.GetSlots()) != 0 || !hasSundayIssue(slots.GetIssues()) {
		t.Fatalf("Sunday slot search: %v, %v", slots, err)
	}
	setStoredDate(sunday)
	filter := &pb.ScheduleFilter{DateFrom: saturday, DateTo: sunday}
	internal, err := schedule.Schedule(ctx, &rpc.ScheduleFetchRequest{Filter: filter, IncludeDrafts: true}, actor)
	if err != nil || len(internal.GetEvents()) != 0 {
		t.Fatalf("internal calendar: %v, %v", internal, err)
	}
	public, err := schedule.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: filter})
	if err != nil || len(public.GetEvents()) != 0 || len(public.GetSubjects()) != 0 {
		t.Fatalf("public calendar: %v, %v", public, err)
	}
}

func TestPersistedCalendarChecksAndCompleteness(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	schedule := service.New(storage.New(db), time.UTC, func(context.Context) ([]service.Group, error) {
		return []service.Group{{Code: "301", Course: 3, Count: 20}, {Code: "401", Course: 4, Count: 20}}, nil
	})
	actor := service.Actor{ID: "editor", CanReviewChanges: true}
	main, clinic := &pb.Site{Id: "main", Name: "Корпус", Address: "Адрес"}, &pb.Site{Id: "clinic", Name: "База", Address: "Адрес", Clinical: true}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: "2026-09-01", DateTo: "2027-01-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{main, clinic},
		Rooms: []*pb.Room{
			{Id: "a", Site: main, Name: "Аудитория", Capacity: 30, OpensAt: 480, ClosesAt: 1140},
			{Id: "b", Site: clinic, Name: "Практикум", Capacity: 30, OpensAt: 480, ClosesAt: 1140},
		},
	}); err != nil {
		t.Fatal(err)
	}
	save := func(day, room string, start int32) *pb.Event {
		t.Helper()
		events, err := schedule.Save(ctx, &rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
			Date: day, StartMinute: &start, DurationMinutes: 30, RoomId: room,
		}}, actor)
		if err != nil || len(events) != 1 {
			t.Fatalf("save draft: %v %v", events, err)
		}
		return events[0]
	}
	publish := func(event *pb.Event) *rpc.EventPublishResponse {
		t.Helper()
		result, err := schedule.Publish(ctx, &rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := save("2026-11-24", "a", 540)
	if result := publish(first); len(result.Events) != 1 {
		t.Fatalf("publish first event: %v", result)
	}
	second := save("2026-11-24", "b", 580)
	slots, err := schedule.Slots(ctx, &rpc.SlotsFetchRequest{
		Details: second.Details, DateFrom: "2026-11-24", DateTo: "2026-11-24",
	}, false)
	if err != nil || len(slots.Issues) != 0 || !slices.ContainsFunc(slots.Slots, func(slot *pb.Slot) bool {
		return slot.Room.GetId() == "b" && slot.StartMinute == 585
	}) {
		t.Fatalf("expected a free slot after the first lesson without travel issues: %v %v", slots, err)
	}
	result := publish(second)
	if len(result.Events) != 1 || result.Events[0].Id != second.Id || len(result.Issues) != 0 {
		t.Fatalf("expected publication without travel issues: %v", result)
	}
	change, err := schedule.CreateChange(ctx, &rpc.ChangeCreateRequest{
		EventId: second.Id, Revision: result.Events[0].Revision, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE,
		Date: "2026-11-24", StartMinute: new(int32(585)), Reason: "Изменилось время",
	}, actor, nil)
	if err != nil || change.Change == nil || len(change.Issues) != 0 {
		t.Fatalf("expected request creation without travel issues: %v %v", change, err)
	}
	decision, err := schedule.DecideChange(ctx, &rpc.ChangeDecideRequest{Id: change.Change.Id, Approve: true}, actor)
	if err != nil || decision.Change.GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED || len(decision.Issues) != 0 {
		t.Fatalf("expected request approval without travel issues: %v %v", decision, err)
	}

	period := &pb.AcademicPeriod{
		Id: "practice", TermId: "term", Type: scheduleenum.PeriodType_PERIOD_TYPE_PRACTICE,
		Audience: &pb.Audience{Group: "301", Course: 3}, DateFrom: "2026-11-25", DateTo: "2026-11-26",
	}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{Periods: []*pb.AcademicPeriod{period}}); err != nil {
		t.Fatal(err)
	}
	exams := &pb.AcademicPeriod{
		Id: "exams", TermId: "term", Type: scheduleenum.PeriodType_PERIOD_TYPE_EXAMS,
		Audience: period.Audience, DateFrom: "2026-11-26", DateTo: "2026-11-28",
	}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{Periods: []*pb.AcademicPeriod{exams}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("periods sharing a boundary date: %v", err)
	}
	lecture := save("2026-11-26", "a", 540)
	result = publish(lecture)
	if len(result.Events) != 0 || len(result.Issues) != 1 || result.Issues[0].Message != "301: в этот день по учебному графику проходит практика" {
		t.Fatalf("group period did not block lecture publication: %v", result)
	}
	lecture = save("2026-11-27", "a", 540)
	if result := publish(lecture); len(result.Events) != 1 || len(result.Issues) != 0 {
		t.Fatalf("overlapping period was not rolled back: %v", result)
	}

	clinical, err := schedule.Save(ctx, &rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE,
		Audiences: []*pb.Audience{{Group: "401", Subgroup: "A", Course: 4}}, ExpectedAttendance: 10,
		Date: "2026-11-28", StartMinute: new(int32(540)), DurationMinutes: 90, RoomId: "b",
	}}, actor)
	if err != nil || len(clinical) != 1 {
		t.Fatalf("save incomplete clinical day: %v %v", clinical, err)
	}
	gaps, err := schedule.Completeness(ctx, "term")
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []scheduleenum.CompletenessGapType{
		scheduleenum.CompletenessGapType_COMPLETENESS_GAP_TYPE_INSTRUCTOR,
		scheduleenum.CompletenessGapType_COMPLETENESS_GAP_TYPE_CLINICAL_DETAILS,
	} {
		if !slices.ContainsFunc(gaps, func(gap *pb.CompletenessGap) bool {
			return gap.Type == kind && gap.Event.GetId() == clinical[0].Id
		}) {
			t.Fatalf("missing %s for incomplete clinical day: %v", kind, gaps)
		}
	}
	if !slices.ContainsFunc(gaps, func(gap *pb.CompletenessGap) bool {
		return gap.Type == scheduleenum.CompletenessGapType_COMPLETENESS_GAP_TYPE_GROUP && gap.Audience.GetGroup() == "401"
	}) {
		t.Fatalf("incomplete clinical day must not count as group coverage: %v", gaps)
	}
}

func TestCalendarRoomSelection(t *testing.T) {
	store := storage.New(testDatabase(t))
	ctx := t.Context()
	schedule := service.New(store, time.UTC, nil)
	site := &pb.Site{Id: "site", Name: "Корпус", Address: "Адрес"}
	rooms := []*pb.Room{
		{Id: "a", Site: site, Name: "Аудитория А", Capacity: 30, OpensAt: 480, ClosesAt: 1140},
		{Id: "b", Site: site, Name: "Аудитория Б", Capacity: 30, OpensAt: 480, ClosesAt: 1140},
		{Id: "draft", Site: site, Name: "Аудитория В", Capacity: 30, OpensAt: 480, ClosesAt: 1140},
	}
	if err := schedule.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: "2026-09-01", DateTo: "2027-01-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{site},
		Rooms:    rooms,
	}); err != nil {
		t.Fatal(err)
	}
	day := time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)
	const published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
	for i, row := range []struct {
		room, group string
		status      scheduleenum.EventStatus
	}{
		{"a", "301", published},
		{"b", "402", published},
		{"draft", "301", scheduleenum.EventStatus_EVENT_STATUS_DRAFT},
	} {
		event := models.Event{
			ID: row.room, Revision: 1, Status: row.status, TermID: "term", SubjectID: "subject",
			Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, Audiences: []models.Audience{{Group: row.group}},
			InstructorID: "teacher", Date: &day, StartMinute: new(int32(540 + i*60)),
			DurationMinutes: 45, RoomID: &row.room, AuthorID: "editor",
		}
		if err := store.InsertEvents(ctx, []models.Event{event}); err != nil {
			t.Fatal(err)
		}
	}
	filter := &pb.ScheduleFilter{DateFrom: day.Format(time.DateOnly)}
	request := &rpc.ScheduleFetchRequest{ByGroup: true, IncludeDrafts: true, Filter: filter}
	actor := service.Actor{Student: true, CanEdit: true}
	check := func(want ...string) {
		t.Helper()
		result, err := schedule.Schedule(ctx, request, actor)
		if err != nil {
			t.Fatal(err)
		}
		options := result.GetRoomOptions()
		if len(options) != 2 || options[0].Id != "a" || options[1].Id != "b" || options[1].GetSite().GetName() != site.Name {
			t.Fatalf("room options should remain available without exposing the draft room: %v", options)
		}
		var ids []string
		for _, event := range result.Events {
			ids = append(ids, event.Id)
		}
		if !slices.Equal(ids, want) {
			t.Fatalf("filter %v returned %v, want %v", filter, ids, want)
		}
	}
	check()
	filter.RoomIds = []string{"a", "b", "draft"}
	check("a", "b")
	filter.Group = "402"
	check("b")
	filter.RoomIds, filter.Group, filter.RoomId = nil, "", "a"
	check("a")
}

func TestPublicArchiveSeparatesTerms(t *testing.T) {
	db := testDatabase(t)
	store := storage.New(db)
	groups := func(context.Context) ([]service.Group, error) {
		return []service.Group{{Code: "301", Course: 3, Count: 20}}, nil
	}
	archive := service.New(store, time.UTC, groups, "archive")
	ctx := t.Context()
	ids := make(map[string]string)
	for _, tc := range []struct{ term, from, to, day string }{
		{"private", "2026-08-01", "2026-08-31", "2026-08-24"},
		{"archive", "2026-09-01", "2026-09-30", "2026-09-08"},
	} {
		site := &pb.Site{Id: tc.term, Name: tc.term, Address: tc.term}
		err := archive.SaveCatalog(ctx, &pb.Catalog{
			Terms:    []*pb.Term{{Id: tc.term, Name: tc.term, DateFrom: tc.from, DateTo: tc.to}},
			Subjects: []*pb.Subject{{Id: tc.term, Name: tc.term}},
			Sites:    []*pb.Site{site},
			Rooms:    []*pb.Room{{Id: tc.term, Name: tc.term, Site: site, Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
		})
		if err != nil {
			t.Fatal(err)
		}
		audiences := []*pb.Audience{{Group: "301", Course: 3}}
		if tc.term == "private" {
			audiences = append(audiences, &pb.Audience{Group: "402", Subgroup: "2", Course: 4})
		}
		drafts, err := archive.Save(ctx, &rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: tc.term, SubjectId: tc.term, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: audiences, InstructorId: "teacher", RoomId: tc.term,
			Date: tc.day, StartMinute: new(int32(540)), DurationMinutes: 90, ExpectedAttendance: 20,
		}}, service.Actor{ID: "editor", CanEdit: true})
		if err != nil {
			t.Fatal(err)
		}
		event := drafts[0]
		res, err := archive.Publish(ctx, &rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision})
		if err != nil || len(res.GetEvents()) != 1 {
			t.Fatalf("publish %s: %v, %v", tc.term, res, err)
		}
		ids[tc.term] = event.Id
	}
	mixed := &pb.ScheduleFilter{DateFrom: "2026-08-24", DateTo: "2026-09-08", Group: "301"}
	view, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: mixed})
	if err != nil || len(view.Events) != 1 || view.Events[0].Id != ids["archive"] || view.AcademicWeek != 1 ||
		len(view.Subjects) != 1 || view.Subjects[0].Id != "archive" || len(view.Sites) != 1 || view.Sites[0].Id != "archive" ||
		len(view.Rooms) != 1 || view.Rooms[0].Id != "archive" || !slices.Equal(view.GroupOptions.GetGroups(), []string{"301"}) {
		t.Fatalf("mixed public range: %v, %v", view, err)
	}
	filtered, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: mixed.DateFrom, DateTo: mixed.DateTo, Group: "402"}})
	if err != nil || len(filtered.Events) != 0 || !slices.Equal(filtered.GroupOptions.GetGroups(), []string{"301"}) {
		t.Fatalf("filtered events and unfiltered public options: %v, %v", filtered, err)
	}
	options, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: mixed.DateFrom, DateTo: mixed.DateTo, Group: "402"}, FilterOptionsOnly: true,
	})
	if err != nil || len(options.Events) != 0 || options.AcademicWeek != view.AcademicWeek ||
		!slices.Equal(options.GroupOptions.GetGroups(), []string{"301"}) || len(options.Subjects) != 1 || options.Subjects[0].Id != "archive" ||
		len(options.Sites) != 1 || options.Sites[0].Id != "archive" || len(options.Rooms) != 1 || options.Rooms[0].SiteId != "archive" {
		t.Fatalf("public options without events: %v, %v", options, err)
	}
	if _, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: mixed, FilterOptionsOnly: true, OmitFilterOptions: true}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("contradictory archive projections: %v", err)
	}
	for _, group := range []string{"301", "402"} {
		feed, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: mixed.DateFrom, DateTo: mixed.DateTo, Group: group}, OmitFilterOptions: true,
		})
		if err != nil || feed.GroupOptions != nil || len(feed.Subjects)+len(feed.Rooms)+len(feed.Sites) != 0 {
			t.Fatalf("subscription metadata for %s: %v, %v", group, feed, err)
		}
		if group == "301" && (len(feed.Events) != 1 || feed.Events[0].Id != ids["archive"]) || group == "402" && len(feed.Events) != 0 {
			t.Fatalf("subscription events for %s: %v", group, feed.Events)
		}
	}
	request := &rpc.ScheduleFetchRequest{Filter: mixed, IncludeGroupOptions: true}
	editor, err := archive.Schedule(ctx, request, service.Actor{CanEdit: true})
	if err != nil || len(editor.Events) != 2 || !slices.Equal(editor.ArchiveLinks.GetEventIds(), []string{ids["archive"]}) ||
		!editor.GroupOptionsIncluded || !slices.Equal(editor.GroupOptions, []string{"301", "402"}) ||
		len(editor.SubgroupOptions) != 1 || editor.SubgroupOptions[0].Group != "402" || editor.SubgroupOptions[0].Subgroup != "2" {
		t.Fatalf("editor calendar metadata: %v, %v", editor, err)
	}
	reader, err := archive.Schedule(ctx, request, service.Actor{Student: true, Groups: []string{"301"}})
	if err != nil || len(reader.Events) != 2 || reader.ArchiveLinks != nil || reader.GroupOptionsIncluded ||
		len(reader.GroupOptions) != 0 || len(reader.SubgroupOptions) != 0 || len(reader.Events[0].Details.Audiences) != 1 {
		t.Fatalf("student calendar metadata: %v, %v", reader, err)
	}
	privateDay := &pb.ScheduleFilter{DateFrom: "2026-08-24"}
	for _, tc := range []struct {
		svc    *service.Service
		filter *pb.ScheduleFilter
	}{{archive, privateDay}, {service.New(store, time.UTC, groups), mixed}} {
		result, err := tc.svc.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{Filter: tc.filter})
		if err != nil || len(result.Events)+len(result.Rooms)+len(result.Sites)+len(result.Subjects) != 0 || result.AcademicWeek != 0 {
			t.Fatalf("expected empty public calendar: %v, %v", result, err)
		}
	}
	for _, actor := range []service.Actor{{Student: true, Groups: []string{"301"}}, {Teacher: true, ID: "teacher"}} {
		result, err := archive.Schedule(ctx, &rpc.ScheduleFetchRequest{Filter: privateDay, Personal: true}, actor)
		if err != nil || len(result.Events) != 1 || result.Events[0].Id != ids["private"] {
			t.Fatalf("personal calendar: %v, %v", result, err)
		}
	}
	t.Run("rooms at multiple locations", func(t *testing.T) {
		if err := db.Exec("INSERT INTO rooms (id,name,room_number,capacity,opens_at,closes_at,location) VALUES ('partner','Партнёрская аудитория','201',20,480,1140,'Улица 1')").Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Exec("UPDATE rooms SET room_number = '201' WHERE id = 'archive'").Error; err != nil {
			t.Fatal(err)
		}
		allocations := []models.EventRoom{
			{EventID: ids["archive"], RoomID: "archive", Seats: 10},
			{EventID: ids["archive"], RoomID: "partner", Seats: 10},
		}
		if err := db.Create(&allocations).Error; err != nil {
			t.Fatal(err)
		}
		result, err := archive.PublicSchedule(ctx, &rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: "2026-09-08", Group: "301", RoomId: "partner"},
		})
		if err != nil || len(result.GetEvents()) != 1 || result.Events[0].Room != "archive · archive, Партнёрская аудитория · Улица 1" ||
			result.Events[0].RoomLabel != "archive · ауд. 201, Улица 1 · ауд. 201 · Партнёрская аудитория" {
			t.Fatalf("public locations for both rooms: %v, %v", result, err)
		}
		byID := make(map[string]*pb.PublicOption, len(result.Rooms))
		for _, option := range result.Rooms {
			byID[option.Id] = option
		}
		if len(byID) != 2 || byID["archive"].GetRoomNumber() != "201" || byID["archive"].GetSiteId() != "archive" ||
			byID["partner"].GetRoomNumber() != "201" || byID["partner"].GetLocation() != "Улица 1" {
			t.Fatalf("public room options for both locations: %v", result.Rooms)
		}
	})
}
