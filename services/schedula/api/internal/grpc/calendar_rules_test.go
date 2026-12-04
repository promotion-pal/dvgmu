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
		{"2026-12-10", nil, scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING, true},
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
					t.Fatalf("unexpected issue for zero minutes: %v", issues)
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
