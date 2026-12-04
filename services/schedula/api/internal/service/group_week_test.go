package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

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
	if issues := (catalog{}).checkSlot(event, nil, true); len(issues) != 0 {
		t.Fatalf("valid split: %v", issues)
	}
	other := models.Event{ID: "occupied", Date: &day, StartMinute: &start, DurationMinutes: 45,
		RoomID: &roomB.ID, Room: roomB, InstructorID: "second"}
	issues := (catalog{}).checkSlot(event, []models.Event{other}, true)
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
