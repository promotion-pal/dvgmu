package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestGroupWeekScoresMatchPlacementAtEveryMinute(t *testing.T) {
	first := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	var dates []time.Time
	for i := range 7 {
		dates = append(dates, first.AddDate(0, 0, 7*i))
	}
	firstGroup := models.Audience{Group: "301", Subgroup: "1"}
	secondGroup := models.Audience{Group: "301", Subgroup: "2"}
	thirdGroup := models.Audience{Group: "302"}
	wholeGroup := models.Audience{Group: "301"}
	lesson := func(start, duration int32, a models.Audience) models.Event {
		return models.Event{StartMinute: &start, DurationMinutes: duration, Audiences: []models.Audience{a}}
	}
	p := placementPeriod{
		base: models.Event{TermID: "term", DurationMinutes: 100, Audiences: []models.Audience{firstGroup, secondGroup, thirdGroup}},
		item: models.WorkloadItem{HoursPerClass: 2},
		occupied: map[time.Time][]models.Event{
			dates[0]: {lesson(745, 20, firstGroup), lesson(570, 65, wholeGroup), lesson(580, 10, firstGroup), lesson(640, 50, secondGroup), lesson(934, 46, thirdGroup)},
			dates[1]: {lesson(1000, 330, secondGroup), lesson(400, 180, thirdGroup)},
			dates[6]: {lesson(610, 30, thirdGroup)},
		},
		attendanceByDate: map[time.Time]placementAttendance{dates[4]: {missing: []string{"301 / 1"}}},
		catalog: catalog{
			holidays: map[time.Time]string{dates[3]: "праздник"},
			periods: map[[3]string][]models.AcademicPeriod{
				{"term", "302", ""}: {{Type: enums.PeriodType_PERIOD_TYPE_PRACTICE, DateFrom: dates[5], DateTo: dates[5]}},
			},
		},
	}
	for _, tc := range []struct {
		name      string
		group     string
		dates     []time.Time
		remaining int32
		partial   bool
	}{
		{"поток с частичным размещением и лимитом дат", "301", dates, 4, true},
		{"окна другой группы", "302", dates, 10, true},
		{"окна всех групп", "", dates, 6, true},
		{"целая серия без праздника", "301", dates[:3], 8, false},
		{"целая серия с праздником", "301", dates, 14, false},
		{"недостаточно часов для целой серии", "301", dates, 4, false},
		{"недостаточно часов для одной даты", "301", dates, 1, true},
		{"нет дат", "301", nil, 4, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p.remaining = tc.remaining
			scores, err := p.groupStartScores(t.Context(), tc.dates, tc.group, tc.partial)
			if err != nil {
				t.Fatal(err)
			}
			capacity := min(int32(len(tc.dates)), p.remaining/p.item.HoursPerClass)
			required := int32(len(tc.dates))
			if tc.partial {
				required = 1
			}
			var expectedBest *rpc.GroupSlot
			for start := dayStart - 1; start+p.base.DurationMinutes <= dayEnd+1; start++ {
				expected := p.groupSlot(tc.dates, start, tc.group, false, tc.partial)
				if got := p.groupWeekSlot(tc.dates, start, tc.group, tc.partial, scores); !proto.Equal(got, expected) {
					t.Fatalf("старт %d: получили %v, ожидали %v", start, got, expected)
				}
				count := min(capacity, expected.AvailableCount)
				if expected.Blocker == "" && (expectedBest == nil || count > min(capacity, expectedBest.AvailableCount) ||
					count == min(capacity, expectedBest.AvailableCount) && (expected.Idle < expectedBest.Idle || expected.Idle == expectedBest.Idle && expectedBest.Start < 510 && start >= 510)) {
					expectedBest = expected
				}
			}
			if best := bestGroupStart(scores, capacity, required); (best == nil) != (expectedBest == nil) || best != nil && *best != expectedBest.Start {
				t.Fatalf("лучший старт %v, ожидали %v", best, expectedBest)
			}
		})
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := p.groupStartScores(ctx, dates, "301", true); !errors.Is(err, context.Canceled) {
		t.Fatalf("отмена не обнаружена: %v", err)
	}
}

func TestGroupSlotUsesVisibleGroupAndChecksWholeStream(t *testing.T) {
	first := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	last := first.AddDate(0, 0, 14)
	group := models.Audience{Group: "301", Subgroup: "1"}
	second := models.Audience{Group: "302"}
	lesson := func(day time.Time, start int32, a models.Audience) models.Event {
		return models.Event{Date: &day, StartMinute: &start, DurationMinutes: 45, Audiences: []models.Audience{a}}
	}
	p := placementPeriod{base: models.Event{DurationMinutes: 100, Audiences: []models.Audience{group, second}}, item: models.WorkloadItem{HoursPerClass: 2}, remaining: 4,
		occupied: map[time.Time][]models.Event{first: {lesson(first, 520, group), lesson(first, 740, group), lesson(first, 620, models.Audience{Group: "301", Subgroup: "2"})},
			last: {lesson(last, 510, second)}}}
	dates := []time.Time{first, last}
	p.remaining = 3
	if got := p.groupSlot(dates, 620, "301", true, false).Blocker; got != "Нужно 4 ак. ч. (2 × 2), в остатке 3 ак. ч." {
		t.Fatalf("series hours: %s", got)
	}
	p.remaining = 4
	for _, tc := range []struct {
		group string
		idle  int32
	}{{"301", 75}, {"302", 65}, {"", 75}} {
		slot := p.groupSlot(dates, 620, tc.group, true, false)
		if slot.Blocker != "" || slot.Idle != tc.idle || len(slot.Gaps) != 4 {
			t.Fatalf("group %s: %v", tc.group, slot)
		}
		if slot.Gaps[0].GetBefore() != 55 || slot.Gaps[0].GetAfter() != 20 || slot.Gaps[2].Before != nil || slot.Gaps[2].After != nil {
			t.Fatalf("neighbors: %v", slot.Gaps)
		}
	}
	p.occupied[last] = append(p.occupied[last], lesson(last, 725, second))
	if p.groupSlot(dates, 620, "301", false, false).Blocker == "" {
		t.Fatal("missed five-minute break of second group on last date")
	}
	partial := p.groupSlot(dates, 620, "301", true, true)
	if partial.Blocker != "" || partial.AvailableCount != 1 || partial.DateBlockers[last.Format(time.DateOnly)] == "" || len(partial.Gaps) != 2 {
		t.Fatalf("available first date with a conflict in the second group on the last date: %v", partial)
	}
}

func TestRecommendationUsesOnlyVisibleIdleAndAllDateBlockers(t *testing.T) {
	a, b := "2026-12-07", "2026-12-14"
	room := func(id string, first, last int32) *rpc.ResourceOption {
		return &rpc.ResourceOption{Id: id, Gaps: []*rpc.DayGap{{Date: a, Before: &first}, {Date: b, After: &last}}}
	}
	options := []*rpc.ResourceOption{room("A", 10, 70), room("B", 20, 20), room("C", 20, 20), {Id: "blocked", Blocker: "конфликт на другой дате"}}
	for _, tc := range []struct {
		visible        map[string]bool
		assigned, want string
	}{
		{map[string]bool{a: true}, "C", "A"}, {map[string]bool{b: true}, "", "B"}, {map[string]bool{a: true, b: true}, "C", "C"},
	} {
		if got := recommended(options, tc.assigned, tc.visible); got != tc.want {
			t.Fatalf("selected %s, want %s", got, tc.want)
		}
	}
}

func TestDepartmentMoveChecksSecondaryResources(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	start := int32(620)
	roomA := models.Room{ID: "a", ClosesAt: 1335, Capacity: 15}
	roomB := models.Room{ID: "b", ClosesAt: 1335, Capacity: 15}
	event := models.Event{ID: "moving", Status: draft, Date: &day, StartMinute: &start, DurationMinutes: 100,
		RoomID: &roomA.ID, Room: roomA, ExpectedAttendance: 30, InstructorID: "first", OtherInstructors: []string{"second"},
		Allocations: []models.EventRoom{{RoomID: roomA.ID, Room: roomA, Seats: 15}, {RoomID: roomB.ID, Room: roomB, Seats: 15}}}
	if issues := (catalog{}).checkSlot(event, nil, departmentMoveSlots); len(issues) != 0 {
		t.Fatalf("valid split: %v", issues)
	}
	other := models.Event{ID: "occupied", Date: &day, StartMinute: &start, DurationMinutes: 45,
		RoomID: &roomB.ID, Room: roomB, InstructorID: "second"}
	issues := (catalog{}).checkSlot(event, []models.Event{other}, departmentMoveSlots)
	found := map[enums.IssueType]bool{}
	for _, issue := range issues {
		found[issue.Type] = true
		if issue.ConflictingEvent != nil {
			t.Fatalf("foreign event visible: %v", issue)
		}
	}
	if !found[enums.IssueType_ISSUE_TYPE_ROOM] || !found[enums.IssueType_ISSUE_TYPE_INSTRUCTOR] {
		t.Fatalf("missing conflict: %v", issues)
	}
}

func TestShortBreakOnlyWithinDraftImport(t *testing.T) {
	day := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	audiences := []models.Audience{{Group: "10101", Course: 1}}
	other := models.Event{AuthorID: "import", Status: draft, Audiences: audiences, StartMinute: new(int32(510)), DurationMinutes: 100}
	p := placementPeriod{base: models.Event{Audiences: audiences, DurationMinutes: 100}, occupied: map[time.Time][]models.Event{day: {other}}}
	for _, tc := range []struct {
		author  string
		start   int32
		allowed bool
	}{
		{"", 615, false}, {"", 620, true}, {"another", 610, false}, {"import", 609, false}, {"import", 610, true}, {"import", 615, true},
	} {
		p.importAuthor = tc.author
		got := p.groupDateSlot(day, tc.start, "", false)
		if (got.Blocker == "") != tc.allowed {
			t.Errorf("%+v: %s", tc, got.Blocker)
		}
	}
	p.occupied[day][0].Status = published
	if p.groupDateSlot(day, 610, "", false).Blocker == "" {
		t.Fatal("short break with a published lesson")
	}
}
