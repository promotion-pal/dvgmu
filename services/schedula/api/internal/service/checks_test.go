package service

import (
	"slices"
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestPlacementAttendance(t *testing.T) {
	event := models.Event{Audiences: []models.Audience{{Group: "101", Course: 1}}}
	groups := []Group{{Code: "101", Course: 1, Count: 30}}
	if got := attendance(event, groups).ExpectedAttendance; got != 30 {
		t.Fatalf("whole group: got %d, want 30", got)
	}
	event.ExpectedAttendance = 25
	if got := attendance(event, groups).ExpectedAttendance; got != 25 {
		t.Fatalf("explicit attendance: got %d, want 25", got)
	}
	event.Audiences[0].Subgroup = "1"
	event.ExpectedAttendance = 0
	if got := attendance(event, groups).ExpectedAttendance; got != 0 {
		t.Fatalf("unknown subgroup size: got %d, want 0", got)
	}
}

func TestRemoteRoomChecks(t *testing.T) {
	day, _ := date("2026-11-24")
	room := models.Room{ID: models.RemoteRoomID, SiteID: models.RemoteRoomID, Capacity: 1, OpensAt: 0, ClosesAt: 1440}
	event := models.Event{
		ID: "first", Date: &day, StartMinute: new(int32(540)), DurationMinutes: 45,
		RoomID: &room.ID, Room: room, ExpectedAttendance: 30, Equipment: []string{"Проектор"},
		InstructorID: "teacher", Audiences: []models.Audience{{Group: "301", Course: 3}},
	}
	other := event
	other.ID, other.InstructorID = "second", "other-teacher"
	other.Audiences = []models.Audience{{Group: "402", Course: 4}}
	c := catalog{}
	if issues := c.check(event, []models.Event{other}); len(issues) != 0 {
		t.Fatalf("independent online classes can run in parallel: %v", issues)
	}
	other.InstructorID, other.Audiences = event.InstructorID, event.Audiences
	issues := c.check(event, []models.Event{other})
	if len(issues) != 2 || issues[0].Type != scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR || issues[1].Type != scheduleenum.IssueType_ISSUE_TYPE_GROUP {
		t.Fatalf("parallel online classes must still check participants: %v", issues)
	}
	other.Room = models.Room{ID: "physical", SiteID: "campus"}
	other.RoomID = &other.Room.ID
	other.StartMinute = new(int32(585))
	if issues := c.check(event, []models.Event{other}); len(issues) != 0 {
		t.Fatalf("online classes do not require travel to a virtual site: %v", issues)
	}
}

func TestConflictUsesIntervalsAndAudience(t *testing.T) {
	day, _ := date("2026-11-24")
	room := models.Room{ID: "a", SiteID: "main", Capacity: 30, OpensAt: 480, ClosesAt: 1140}
	event := models.Event{
		ID: "first", Date: &day, StartMinute: new(int32(540)), DurationMinutes: 90,
		RoomID: &room.ID, Room: room, ExpectedAttendance: 20, InstructorID: "instructor",
		Audiences: []models.Audience{{Group: "402", Subgroup: "A", Course: 4}},
	}
	other := event
	other.ID = "second"
	other.StartMinute = new(int32(600))
	checks := catalog{travel: map[[2]string]int32{{"main", "clinic"}: 20}}
	for _, start := range []int32{540, 600} {
		other.StartMinute = &start
		issues := checks.check(event, []models.Event{other})
		for _, kind := range []scheduleenum.IssueType{scheduleenum.IssueType_ISSUE_TYPE_GROUP, scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR, scheduleenum.IssueType_ISSUE_TYPE_ROOM} {
			if !slices.ContainsFunc(issues, func(issue *pb.Issue) bool {
				return issue.Type == kind && issue.Event.Id == event.ID && issue.ConflictingEvent.GetId() == other.ID &&
					issue.ConflictingEvent.GetStartMinute() == start
			}) {
				t.Fatalf("start %d, missing %s: %v", start, kind, issues)
			}
		}
	}
	other.StartMinute = new(int32(630))
	if issues := checks.check(event, []models.Event{other}); len(issues) != 0 {
		t.Fatalf("adjacent events in one room: %v", issues)
	}

	other.Room = models.Room{ID: "b", SiteID: "clinic"}
	other.RoomID = &other.Room.ID
	other.Audiences = []models.Audience{{Group: "402", Subgroup: "B", Course: 4}}
	other.InstructorID = "another"
	other.StartMinute = new(int32(600))
	if issues := checks.check(event, []models.Event{other}); len(issues) != 0 {
		t.Fatalf("different subgroups and resources: %v", issues)
	}
	other.Audiences[0].Subgroup = ""
	other.StartMinute = new(int32(640))
	issues := checks.check(event, []models.Event{other})
	if len(issues) != 1 || issues[0].Type != scheduleenum.IssueType_ISSUE_TYPE_TRAVEL {
		t.Fatalf("expected insufficient travel time for the whole group: %v", issues)
	}
}

func TestTravelOnlyBetweenConsecutiveLessons(t *testing.T) {
	day, _ := date("2026-11-24")
	group := models.Audience{Group: "402", Course: 4}
	subgroup := models.Audience{Group: "402", Subgroup: "A", Course: 4}
	lesson := func(id, site string, start int32, audience models.Audience) models.Event {
		room := models.Room{ID: site, SiteID: site, Capacity: 30, OpensAt: 480, ClosesAt: 1140}
		return models.Event{
			ID: id, Date: &day, StartMinute: &start, DurationMinutes: 30,
			RoomID: &room.ID, Room: room, ExpectedAttendance: 20, InstructorID: "teacher",
			Audiences: []models.Audience{audience},
		}
	}
	first := lesson("first", "a", 540, group)
	middle := lesson("middle", "b", 575, subgroup)
	last := lesson("last", "c", 615, subgroup)
	c := catalog{travel: map[[2]string]int32{{"a", "b"}: 5, {"b", "c"}: 10, {"a", "c"}: 60}}
	if issues := c.check(first, []models.Event{middle, last}); len(issues) != 0 {
		t.Fatalf("non-consecutive lessons for both group and teacher: %v", issues)
	}
	otherTeacher := middle
	otherTeacher.InstructorID = "another"
	cancelledMiddle := middle
	cancelledMiddle.Status = cancelled
	for _, tc := range []struct {
		name   string
		middle models.Event
		last   models.Event
	}{
		{"teacher remains consecutive", otherTeacher, last},
		{"other subgroups remain consecutive", middle, lesson("last", "c", 615, group)},
		{"cancelled lesson does not interrupt travel", cancelledMiddle, last},
		{"previous time of moved lesson", lesson(first.ID, "b", 575, subgroup), last},
	} {
		t.Run(tc.name, func(t *testing.T) {
			issues := c.check(first, []models.Event{tc.middle, tc.last})
			if len(issues) != 1 || issues[0].Type != scheduleenum.IssueType_ISSUE_TYPE_TRAVEL || issues[0].ConflictingEvent.GetId() != last.ID {
				t.Fatalf("expected travel conflict with last lesson: %v", issues)
			}
		})
	}
}

func TestTravelUsesOnlyTheConfiguredDirection(t *testing.T) {
	day, _ := date("2026-11-24")
	lesson := func(id, site string, start int32) models.Event {
		room := models.Room{ID: id, SiteID: site, Capacity: 30, OpensAt: 480, ClosesAt: 1140}
		return models.Event{
			ID: id, Date: &day, StartMinute: &start, DurationMinutes: 30,
			RoomID: &room.ID, Room: room, ExpectedAttendance: 20, InstructorID: "teacher",
		}
	}
	first := lesson("first", "main", 540)
	second := lesson("second", "clinic", 580)
	for _, tc := range []struct {
		name    string
		travel  map[[2]string]int32
		kind    scheduleenum.IssueType
		message string
	}{
		{name: "missing"},
		{name: "only reverse direction", travel: map[[2]string]int32{{"clinic", "main"}: 15}},
		{name: "explicit zero", travel: map[[2]string]int32{{"main", "clinic"}: 0}},
		{name: "exact norm", travel: map[[2]string]int32{{"main", "clinic"}: 10}},
		{name: "too short", travel: map[[2]string]int32{{"main", "clinic"}: 15}, kind: scheduleenum.IssueType_ISSUE_TYPE_TRAVEL, message: "На переход 10 мин, требуется 15 мин"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			issues := (catalog{travel: tc.travel}).check(second, []models.Event{first})
			if tc.message == "" {
				if len(issues) != 0 {
					t.Fatalf("unexpected issue: %v", issues)
				}
				return
			}
			if len(issues) != 1 || issues[0].Type != tc.kind ||
				issues[0].Message != tc.message || issues[0].Event.GetId() != second.ID || issues[0].ConflictingEvent.GetId() != first.ID {
				t.Fatalf("wrong travel issue: %v", issues)
			}
		})
	}
	second.Room.SiteID = first.Room.SiteID
	if issues := (catalog{}).check(second, []models.Event{first}); len(issues) != 0 {
		t.Fatalf("different rooms in the same site do not need a norm: %v", issues)
	}
}

func TestHallRecommendationWithoutTravelNorm(t *testing.T) {
	day, _ := date("2026-11-24")
	previous := models.Room{ID: "previous", SiteID: "main"}
	fit := models.Room{ID: "fit", SiteID: "second", Capacity: 20, OpensAt: 480, ClosesAt: 1140}
	large := models.Room{ID: "large", SiteID: "main", Capacity: 40, OpensAt: 480, ClosesAt: 1140}
	audience := []models.Audience{{Group: "301", Course: 3}}
	p := placementPeriod{}
	p.catalog.Rooms = []models.Room{fit, large}
	p.setRoomOccupancy([]models.Event{{
		ID: "previous-lesson", Date: &day, StartMinute: new(int32(480)), DurationMinutes: 145,
		RoomID: &previous.ID, Room: previous, Audiences: audience,
	}})
	lecture := models.Event{
		Date: &day, StartMinute: new(int32(640)), DurationMinutes: 100, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: audience, ExpectedAttendance: 20, LectureHallAssigned: true,
	}
	out := &rpc.LectureHallsFetchResponse{}
	if err := p.hallOptions(t.Context(), []models.Event{lecture}, out); err != nil {
		t.Fatal(err)
	}
	if out.RecommendedRoomId != fit.ID || len(out.Options) != 2 || len(out.Options[0].Dates) != 1 ||
		len(out.Options[0].Dates[0].Warnings) != 0 || len(out.Options[0].Dates[0].Blockers) != 0 {
		t.Fatalf("expected the smaller hall without travel issues: %v", out)
	}
}

func TestGroupPeriodRestrictsPlacementAndSupportsSubgroupOverride(t *testing.T) {
	day, _ := date("2026-11-24")
	room := models.Room{
		ID: "clinic-1", Capacity: 30, OpensAt: 480, ClosesAt: 1140,
		Site: models.Site{Clinical: true, Address: "Адрес"},
	}
	practice := models.AcademicPeriod{
		ID: "practice", TermID: "term", Group: "301", Course: 3,
		Type: scheduleenum.PeriodType_PERIOD_TYPE_PRACTICE, DateFrom: day.AddDate(0, 0, -1), DateTo: day,
	}
	exams := models.AcademicPeriod{
		ID: "exam", TermID: "term", Group: "301", Subgroup: "B", Course: 3,
		Type: scheduleenum.PeriodType_PERIOD_TYPE_EXAMS, DateFrom: day, DateTo: day,
	}
	c := catalogFromRows(storage.Catalog{Periods: []models.AcademicPeriod{practice, exams}})
	event := models.Event{
		TermID: "term", Date: &day, StartMinute: new(int32(540)), DurationMinutes: 90,
		Room: room, RoomID: &room.ID, ExpectedAttendance: 15, InstructorID: "instructor",
		Department: "Кафедра", MeetingPoint: "Вход",
	}
	for _, tc := range []struct {
		name     string
		subgroup string
		kind     scheduleenum.EventType
		problem  string
	}{
		{"third-year clinical day", "A", scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE, ""},
		{"lecture during inherited practice", "A", scheduleenum.EventType_EVENT_TYPE_LECTURE, "301 / A: в этот день по учебному графику проходит практика"},
		{"exam in subgroup override", "B", scheduleenum.EventType_EVENT_TYPE_EXAM, ""},
		{"clinical day in subgroup exams", "B", scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE, "301 / B: в этот день по учебному графику проходит сессия"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			event.Type = tc.kind
			event.Audiences = []models.Audience{{Group: "301", Subgroup: tc.subgroup, Course: 3}}
			issues := c.check(event, nil)
			if tc.problem == "" {
				if len(issues) != 0 {
					t.Fatalf("unexpected issue: %v", issues)
				}
			} else if len(issues) != 1 || issues[0].Type != scheduleenum.IssueType_ISSUE_TYPE_AVAILABILITY || issues[0].Message != tc.problem {
				t.Fatalf("unexpected placement result: %v", issues)
			}
		})
	}
}

func TestSlotOrderUsesTimeAndOffersAlternativeRoom(t *testing.T) {
	day, _ := date("2026-11-24")
	late := models.Room{ID: "late", Capacity: 30, OpensAt: 780, ClosesAt: 1140}
	early := models.Room{ID: "early", Capacity: 30, OpensAt: 480, ClosesAt: 720}
	backup := models.Room{ID: "backup", Capacity: 30, OpensAt: 480, ClosesAt: 720}
	c := catalog{}
	c.Rooms = []models.Room{late, early, backup}
	details := models.Event{DurationMinutes: 60, ExpectedAttendance: 20, InstructorID: "teacher"}
	result := c.availableSlots(details, models.Event{}, day, day, nil, nil, slotScope{})
	if len(result.Slots) == 0 || result.Slots[0].StartMinute != 480 || result.Slots[0].Room.Id != early.ID {
		t.Fatalf("expected earliest slot across rooms: %v", result)
	}
	original := details
	original.ID, original.Date, original.StartMinute, original.Room = "original", &day, new(int32(557)), early
	details.ID = original.ID
	result = c.availableSlots(details, original, day, day, nil, nil, slotScope{})
	if len(result.Slots) < 2 || result.Slots[0].StartMinute != 557 || result.Slots[0].Room.Id != backup.ID ||
		result.Slots[1].StartMinute != 555 || result.Slots[1].Room.Id != early.ID {
		t.Fatalf("expected an alternative room at the original time, then nearest time: %v", result)
	}
}

func TestPortalBookingNotOfferedAsFreeSlot(t *testing.T) {
	day, _ := date("2026-11-24")
	room := models.Room{ID: "reserved", Capacity: 30, OpensAt: 480, ClosesAt: 720}
	c := catalog{}
	c.Rooms = []models.Room{room}
	c.bookings = map[time.Time][]models.Booking{day: {{RoomID: room.ID, StartMinute: 480, DurationMinutes: 240, PortalReservation: true}}}
	result := c.availableSlots(models.Event{DurationMinutes: 60, ExpectedAttendance: 20, InstructorID: "teacher"}, models.Event{}, day, day, nil, nil, slotScope{})
	if len(result.Slots) != 0 {
		t.Fatal("reserved room offered", result)
	}
}

func TestAcademicStartsIncludeEveningSlots(t *testing.T) {
	for _, tc := range []struct {
		duration  int32
		lastStart int32
	}{
		{45, 20*60 + 30},
		{100, 19*60 + 30},
		{145, 19*60 + 30},
		{185, 18*60 + 30},
		{255, 17*60 + 30},
	} {
		starts := academicStarts(tc.duration)
		if len(starts) == 0 || starts[0] != 510 || starts[len(starts)-1] != tc.lastStart {
			t.Errorf("duration %d: starts %v, want last start %d", tc.duration, starts, tc.lastStart)
		}
	}
}

func TestRecurrenceUsesAcademicWeek(t *testing.T) {
	termStart, _ := date("2026-09-01")
	from, _ := date("2026-11-23")
	to, _ := date("2027-01-30")
	events, err := expand(models.Event{ID: "series", Date: &from}, &pb.Series{
		Recurrence: scheduleenum.Recurrence_RECURRENCE_EVEN, DateTo: "2026-12-14",
		Slots: []*pb.WeeklySlot{
			{Weekday: 1, StartMinute: 540, DurationMinutes: 90},
			{Weekday: 3, StartMinute: 630, DurationMinutes: 120},
		},
	}, models.Term{DateFrom: termStart, DateTo: to})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"2026-11-30", "2026-12-02", "2026-12-14"}
	if len(events) != len(want) {
		t.Fatalf("got %d dates, want %d", len(events), len(want))
	}
	for i, event := range events {
		if event.Date.Format(time.DateOnly) != want[i] || event.SeriesID == nil || *event.SeriesID != "series" {
			t.Fatalf("event %d: %+v", i, event)
		}
	}
	if events[0].EndMinute() != 630 || events[1].EndMinute() != 750 {
		t.Fatalf("wrong end times: %d, %d", events[0].EndMinute(), events[1].EndMinute())
	}
}

func TestSeriesRejectsOverlappingWeeklySlots(t *testing.T) {
	from, _ := date("2026-11-23")
	term := models.Term{DateFrom: from, DateTo: from.AddDate(0, 0, 7)}
	event := models.Event{Date: &from}
	series := &pb.Series{
		Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY, DateTo: "2026-11-29",
		Slots: []*pb.WeeklySlot{
			{Weekday: 1, StartMinute: 540, DurationMinutes: 90},
			{Weekday: 1, StartMinute: 540, DurationMinutes: 90},
		},
	}
	for _, start := range []int32{540, 600} {
		series.Slots[1].StartMinute = start
		if _, err := expand(event, series, term); err == nil {
			t.Fatalf("accepted overlapping slot at minute %d", start)
		}
	}
	series.Slots[1].StartMinute = 630
	if events, err := expand(event, series, term); err != nil || len(events) != 2 {
		t.Fatalf("expected two adjacent slots, got %v: %v", events, err)
	}
}

func TestPersonalSubgroupBelongsToOneActiveGroup(t *testing.T) {
	day, _ := date("2026-12-02")
	previous, next := day.AddDate(0, 0, -1), day.AddDate(0, 0, 1)
	actor := Actor{Student: true, Groups: []string{"301", "402"}}
	rows := []models.SubgroupMembership{
		{Group: "301", Subgroup: "1", DateFrom: previous, DateTo: day},
		{Group: "301", Subgroup: "2", DateFrom: next, DateTo: next},
		{Group: "402", Subgroup: "2", DateFrom: day, DateTo: next},
	}
	for _, tc := range []struct {
		group, subgroup string
		day             time.Time
		want            bool
	}{
		{"301", "", day, true},
		{"301", "1", previous, true},
		{"301", "1", day, true},
		{"301", "2", day, false},
		{"402", "2", day, true},
		{"402", "1", day, false},
		{"301", "1", next, false},
		{"301", "2", next, true},
		{"999", "", day, false},
	} {
		a := models.Audience{Group: tc.group, Subgroup: tc.subgroup}
		if got := studentAt(actor, rows, a, &tc.day); got != tc.want {
			t.Errorf("%s/%s on %s: got %v, want %v", tc.group, tc.subgroup, tc.day.Format(time.DateOnly), got, tc.want)
		}
	}
}

func TestPlacementWeekParity(t *testing.T) {
	start, _ := date("2026-09-01")
	from, _ := date("2026-09-03")
	to, _ := date("2026-09-28")
	for _, tc := range []struct {
		recurrence scheduleenum.Recurrence
		want       []string
	}{
		{scheduleenum.Recurrence_RECURRENCE_WEEKLY, []string{"2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"}},
		{scheduleenum.Recurrence_RECURRENCE_EVEN, []string{"2026-09-07", "2026-09-21"}},
		{scheduleenum.Recurrence_RECURRENCE_ODD, []string{"2026-09-14", "2026-09-28"}},
	} {
		dates, err := placementDates(from, &rpc.WorkloadRepeat{DateTo: "2026-09-28", Weekday: 1, Recurrence: tc.recurrence}, models.WorkloadItem{DateTo: to}, start)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, d := range dates {
			got = append(got, d.Format(time.DateOnly))
		}
		if !slices.Equal(got, tc.want) {
			t.Fatalf("%v: got %v, want %v", tc.recurrence, got, tc.want)
		}
	}
}

func TestPlacementDatesExcludeSunday(t *testing.T) {
	sunday, _ := date("2026-12-06")
	monday := sunday.AddDate(0, 0, 1)
	item := models.WorkloadItem{DateTo: monday}
	if _, err := placementDates(sunday, nil, item, sunday); err == nil {
		t.Fatal("accepted Sunday for a single placement")
	}
	repeat := &rpc.WorkloadRepeat{DateTo: monday.Format(time.DateOnly), Weekday: 7, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}
	if _, err := placementDates(sunday, repeat, item, sunday); err == nil {
		t.Fatal("accepted Sunday for weekly placement")
	}
	repeat.Weekday = 1
	if dates, err := placementDates(sunday, repeat, item, sunday); err != nil || !slices.Equal(dates, []time.Time{monday}) {
		t.Fatalf("Monday repetition in a period beginning on Sunday: %v, %v", dates, err)
	}
}

func TestDatedAttendance(t *testing.T) {
	for _, test := range []struct {
		name     string
		previous int32
		override *int32
		roster   placementAttendance
		want     int32
	}{
		{"legacy retains 30", 30, nil, placementAttendance{known: 25}, 30},
		{"legacy grows to 35", 30, nil, placementAttendance{known: 35}, 35},
		{"automatic can decrease", 30, new(int32(0)), placementAttendance{known: 25}, 25},
		{"automatic requires complete roster", 30, new(int32(0)), placementAttendance{known: 25, missing: []string{"102"}}, 0},
		{"manual floor survives a prior increase", 35, new(int32(30)), placementAttendance{known: 25}, 30},
		{"manual cannot undercount known students", 25, new(int32(25)), placementAttendance{known: 35}, 35},
	} {
		t.Run(test.name, func(t *testing.T) {
			for _, kind := range []scheduleenum.EventType{scheduleenum.EventType_EVENT_TYPE_LECTURE, scheduleenum.EventType_EVENT_TYPE_LAB} {
				got := datedAttendance(models.Event{Type: kind, ExpectedAttendance: test.previous, AttendanceOverride: test.override}, test.roster)
				if got != test.want {
					t.Fatalf("%v: got %d, want %d", kind, got, test.want)
				}
			}
		})
	}
}
