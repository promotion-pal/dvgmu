package grpc_test

import (
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestDirectMoveGroupBreak(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	const targetDay = "2026-12-01"
	publish := func(day string, start int32) *pb.Event {
		t.Helper()
		draft, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LAB,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher", RoomId: "a214",
			Date: day, StartMinute: &start, DurationMinutes: 45,
		}}, client.as("scheduler")))
		if err != nil || len(draft.Msg.Events) != 1 {
			t.Fatalf("draft: %v, %v", draft, err)
		}
		event := draft.Msg.Events[0]
		result, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision}, client.as("publisher")))
		if err != nil || len(result.Msg.Events) != 1 {
			t.Fatalf("publish: %v, %v", result, err)
		}
		return result.Msg.Events[0]
	}
	first := publish(targetDay, 540)
	second := publish("2026-12-02", 540)
	query := &rpc.ChangeOptionsFetchRequest{EventId: second.Id, Date: targetDay,
		Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, DirectMove: true}
	if _, err := client.ChangeOptionsFetch(ctx, signed(query, client.as("teacher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("teacher requested direct move options: %v", err)
	}
	options, err := client.ChangeOptionsFetch(ctx, signed(query, client.as("publisher")))
	if err != nil {
		t.Fatal(err)
	}
	hasSlot := func(start int32) bool {
		return slices.ContainsFunc(options.Msg.Slots, func(slot *rpc.ChangeSlot) bool {
			return slot.StartMinute == start && slices.Contains(slot.RoomIds, "a214")
		})
	}
	if hasSlot(590) || !hasSlot(595) {
		t.Fatalf("direct move options ignored the required group break: %v", options)
	}
	move := &rpc.EventMoveRequest{EventId: second.Id, Revision: second.Revision, Date: targetDay, StartMinute: new(int32(590)), RoomId: "a214", Reason: "Перенос"}
	blocked, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || blocked.Msg.Event != nil || !slices.ContainsFunc(blocked.Msg.Issues, func(issue *pb.Issue) bool {
		return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_GROUP && issue.ConflictingEvent.GetId() == first.Id
	}) {
		t.Fatalf("five-minute break accepted: %v, %v", blocked, err)
	}
	*move.StartMinute = 595
	moved, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || moved.Msg.Event.GetId() != second.Id || moved.Msg.Event.GetDetails().GetStartMinute() != 595 ||
		moved.Msg.Event.Change != scheduleenum.ChangeType_CHANGE_TYPE_MOVE {
		t.Fatalf("ten-minute break blocked: %v, %v", moved, err)
	}
	if _, err := client.EventMove(ctx, signed(move, client.as("publisher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale revision accepted: %v", err)
	}
}

func TestDirectClinicalMoveMeetingPoint(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	base1 := &pb.Site{Id: "clinic-1", Name: "Клиническая база 1", Address: "Адрес 1", MeetingPoint: "Вход базы 1", Clinical: true}
	base2 := &pb.Site{Id: "clinic-2", Name: "Клиническая база 2", Address: "Адрес 2", MeetingPoint: "Вход базы 2", Clinical: true}
	base3 := &pb.Site{Id: "clinic-3", Name: "Клиническая база 3", Address: "Адрес 3", Clinical: true}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Sites: []*pb.Site{base1, base2, base3},
		Rooms: []*pb.Room{
			{Id: "clinic-1a", Name: "Аудитория 1А", Site: base1, Capacity: 30, ClosesAt: 1140},
			{Id: "clinic-1b", Name: "Аудитория 1Б", Site: base1, Capacity: 30, ClosesAt: 1140},
			{Id: "clinic-2a", Name: "Аудитория 2А", Site: base2, Capacity: 30, ClosesAt: 1140},
			{Id: "clinic-3a", Name: "Аудитория 3А", Site: base3, Capacity: 30, ClosesAt: 1140},
		},
	}}, client.as("admin"))); err != nil {
		t.Fatal(err)
	}
	const day, originalPoint = "2026-12-01", "Приёмное отделение базы 1"
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE,
		Audiences: []*pb.Audience{{Group: "301", Subgroup: "1", Course: 3}}, Department: "Терапия", ExpectedAttendance: 10,
		InstructorId: "teacher", Date: day, StartMinute: new(int32(540)), DurationMinutes: 45, RoomId: "clinic-1a", MeetingPoint: originalPoint,
	}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: details, Series: &pb.Series{
		DateTo: "2026-12-08", Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY,
		Slots: []*pb.WeeklySlot{{Weekday: 2, StartMinute: 540, DurationMinutes: 45}},
	}}, client.as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("weekly clinical cycle was accepted: %v", err)
	}
	drafts, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: details}, client.as("scheduler")))
	if err != nil || len(drafts.Msg.Events) != 1 {
		t.Fatalf("draft: %v, %v", drafts, err)
	}
	draft := drafts.Msg.Events[0]
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, client.as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v, %v", pub, err)
	}
	e := pub.Msg.Events[0]
	ordinary := &rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_CLASS,
		Audiences: details.Audiences, Date: day, StartMinute: new(int32(660)), DurationMinutes: 45,
	}}
	if _, err := client.EventSave(ctx, signed(ordinary, client.as("scheduler"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("another pair was accepted on a legacy clinical day: %v", err)
	}
	ordinary.Details.Date = "2026-12-02"
	if _, err := client.EventSave(ctx, signed(ordinary, client.as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	moveToBusyDay, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{
		EventId: e.Id, Revision: e.Revision, Date: ordinary.Details.Date, StartMinute: details.StartMinute,
		RoomId: details.RoomId, Reason: "Перенос цикла",
	}, client.as("publisher")))
	if err != nil || moveToBusyDay.Msg.Event != nil ||
		!slices.ContainsFunc(moveToBusyDay.Msg.Issues, func(issue *pb.Issue) bool {
			return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_GROUP && issue.Message == "День группы занят циклом"
		}) {
		t.Fatalf("legacy clinical day moved onto another pair: %v, %v", moveToBusyDay, err)
	}
	move := &rpc.EventMoveRequest{EventId: e.Id, Revision: e.Revision, Date: day, StartMinute: new(int32(540)), RoomId: "clinic-1b", Reason: "Смена аудитории"}
	sameBase, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || sameBase.Msg.Event.GetDetails().GetMeetingPoint() != originalPoint {
		t.Fatalf("original meeting point lost within the same base: %v, %v", sameBase, err)
	}
	move.Revision, move.RoomId = sameBase.Msg.Event.Revision, "clinic-3a"
	if _, err := client.EventMove(ctx, signed(move, client.as("publisher"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("move to a base with no meeting point: %v", err)
	}
	move.RoomId = "clinic-2a"
	otherBase, err := client.EventMove(ctx, signed(move, client.as("publisher")))
	if err != nil || otherBase.Msg.Event.GetId() != e.Id || otherBase.Msg.Event.GetRoom().GetSite().GetId() != base2.Id ||
		otherBase.Msg.Event.GetDetails().GetMeetingPoint() != base2.MeetingPoint {
		t.Fatalf("meeting point did not follow the base: %v, %v", otherBase, err)
	}
	personal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{DateFrom: day}}, client.as("teacher")))
	if err != nil || len(personal.Msg.Events) != 1 || personal.Msg.Events[0].Details.MeetingPoint != base2.MeetingPoint {
		t.Fatalf("personal calendar has the wrong meeting point: %v, %v", personal, err)
	}
}

func TestTravelNorms(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	otherSite := &pb.Site{Id: "second-building", Name: "Второй корпус", Address: "Другой адрес"}
	_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Sites: []*pb.Site{otherSite},
		Rooms: []*pb.Room{{Id: "b10", Site: otherSite, Name: "Аудитория 10", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
	}}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		day       string
		norm      *int32
		issue     scheduleenum.IssueType
		published bool
	}{
		{"2026-12-10", nil, scheduleenum.IssueType_ISSUE_TYPE_UNSPECIFIED, true},
		{"2026-12-11", new(int32(0)), scheduleenum.IssueType_ISSUE_TYPE_UNSPECIFIED, true},
		{"2026-12-12", new(int32(20)), scheduleenum.IssueType_ISSUE_TYPE_TRAVEL, false},
	} {
		if tc.norm != nil {
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
				TravelTimes: []*pb.TravelTime{{FromSiteId: "main", ToSiteId: otherSite.Id, Minutes: *tc.norm}},
			}}, client.as("admin")))
			if err != nil {
				t.Fatal(err)
			}
		}
		draft := func(room string, start int32) *pb.Event {
			t.Helper()
			response, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
				TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
				Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
				Date: tc.day, StartMinute: &start, DurationMinutes: 60, RoomId: room,
			}}, client.as("admin")))
			if err != nil || len(response.Msg.Events) != 1 {
				t.Fatalf("create draft on %s: %v %v", tc.day, response, err)
			}
			return response.Msg.Events[0]
		}
		first := draft("a214", 540)
		publish := func(event *pb.Event) *rpc.EventPublishResponse {
			t.Helper()
			response, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision}, client.as("admin")))
			if err != nil {
				t.Fatal(err)
			}
			return response.Msg
		}
		if result := publish(first); len(result.Events) != 1 || len(result.Issues) != 0 {
			t.Fatalf("publish first event on %s: %v", tc.day, result)
		}
		second := draft("b10", 610)
		assertIssue := func(issues []*pb.Issue) {
			t.Helper()
			if tc.issue == scheduleenum.IssueType_ISSUE_TYPE_UNSPECIFIED {
				if len(issues) != 0 {
					t.Fatalf("unexpected issue on %s: %v", tc.day, issues)
				}
			} else if len(issues) != 1 || issues[0].Type != tc.issue || issues[0].ConflictingEvent.GetId() != first.Id {
				t.Fatalf("wrong issue on %s: %v", tc.day, issues)
			}
		}
		checked, err := client.EventCheckFetch(ctx, signed(&rpc.EventCheckFetchRequest{Id: second.Id}, client.as("admin")))
		if err != nil {
			t.Fatal(err)
		}
		assertIssue(checked.Msg.Issues)
		result := publish(second)
		assertIssue(result.Issues)
		if (len(result.Events) == 1) != tc.published {
			t.Fatalf("unexpected publication result on %s: %v", tc.day, result)
		}
	}
}

func TestHolidayBlocksDraftsAndPublication(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	lesson := &rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		Date: "2027-01-12", StartMinute: new(int32(540)), DurationMinutes: 90, RoomId: "a214", ExpectedAttendance: 20,
	}}
	before, err := client.EventSave(ctx, signed(lesson, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	draft := before.Msg.Events[0]
	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Holidays: []*pb.Holiday{{Date: lesson.Details.Date, Name: "Контрольный праздник"}},
	}}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	result, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, client.as("admin")))
	if err != nil || len(result.Msg.Events) != 0 || !slices.ContainsFunc(result.Msg.Issues, func(i *pb.Issue) bool {
		return i.Type == scheduleenum.IssueType_ISSUE_TYPE_HOLIDAY
	}) {
		t.Fatalf("publication on a newly added holiday: %v, %v", result, err)
	}
	if _, err := client.EventSave(ctx, signed(lesson, client.as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("created manual draft on holiday: %v", err)
	}
	lesson.Details.Date = "2027-01-05"
	lesson.Series = &pb.Series{Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY, DateTo: "2027-01-12",
		Slots: []*pb.WeeklySlot{{Weekday: 2, StartMinute: 540, DurationMinutes: 90}},
	}
	if _, err := client.EventSave(ctx, signed(lesson, client.as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("saved series containing holiday: %v", err)
	}
	found, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: lesson.Details.Date}, IncludeDrafts: true,
	}, client.as("admin")))
	if err != nil || len(found.Msg.Events) != 0 {
		t.Fatalf("partial series persisted: %v, %v", found, err)
	}
}

func TestHolidayTermBoundaries(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	save := func(c *pb.Catalog) error {
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: c}, client.as("admin")))
		return err
	}
	term := &pb.Term{Id: "holiday-bounds", Name: "Тестовый семестр", DateFrom: "2028-09-01", DateTo: "2028-12-31"}
	first := &pb.Holiday{Date: term.DateFrom, Name: "Первый день"}
	last := &pb.Holiday{Date: term.DateTo, Name: "Последний день"}
	if err := save(&pb.Catalog{Terms: []*pb.Term{term}, Holidays: []*pb.Holiday{first, last}}); err != nil {
		t.Fatal(err)
	}
	for _, date := range []string{"2028-08-31", "2029-01-01"} {
		err := save(&pb.Catalog{Holidays: []*pb.Holiday{
			{Date: first.Date, Name: "Не должно сохраниться"}, {Date: date, Name: "За границей"},
		}})
		if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), date) {
			t.Fatalf("holiday outside semester %s: %v", date, err)
		}
	}
	term.DateTo = "2028-12-30"
	if err := save(&pb.Catalog{Terms: []*pb.Term{term}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("shrunk semester past an existing holiday: %v", err)
	}
	fetched, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	c := fetched.Msg.Catalog
	if !slices.ContainsFunc(c.Terms, func(row *pb.Term) bool { return row.Id == term.Id && row.DateTo == last.Date }) {
		t.Fatal("rejected date change affected semester")
	}
	var dates []string
	for _, day := range c.Holidays {
		if day.Date >= "2028-08-31" && day.Date <= "2029-01-01" {
			dates = append(dates, day.Date+" "+day.Name)
		}
	}
	if !slices.Equal(dates, []string{first.Date + " " + first.Name, last.Date + " " + last.Name}) {
		t.Fatalf("saved holidays after rejected requests: %v", dates)
	}
}
