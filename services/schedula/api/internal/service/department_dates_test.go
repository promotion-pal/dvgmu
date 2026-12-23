package service

import (
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	rpc "fesmu/contract/schedula/service"
)

func TestDepartmentEventsOnDates(t *testing.T) {
	first := time.Date(2026, 9, 30, 0, 0, 0, 0, time.UTC)
	second := first.AddDate(0, 0, 7)
	third := second.AddDate(0, 0, 7)
	events := []models.Event{
		{ID: "a", Revision: 1, Date: &first},
		{ID: "b", Revision: 3, Date: &second, LectureHallAssigned: true},
		{ID: "c", Revision: 2, Date: &third},
		{ID: "d", Revision: 4, Date: &third},
	}
	all, err := departmentEventsOnDates(events, nil)
	if err != nil || len(all) != len(events) || !all[1].LectureHallAssigned {
		t.Fatalf("whole series: %v, %v", all, err)
	}
	selected, err := departmentEventsOnDates(events, []string{"2026-10-14", "2026-09-30"})
	if err != nil {
		t.Fatal(err)
	}
	refs := []*rpc.WorkloadRef{{Id: "a", Revision: 1}, {Id: "c", Revision: 2}, {Id: "d", Revision: 4}}
	if !sameMembers(selected, refs) || !slices.EqualFunc(selected, refs, func(e models.Event, ref *rpc.WorkloadRef) bool {
		return e.ID == ref.Id
	}) {
		t.Fatalf("expected all occurrences on selected dates in calendar order: %v", selected)
	}
	if sameMembers(all, refs) || sameMembers(selected, refs[:2]) {
		t.Fatal("accepted incomplete list of members")
	}
	refs[2].Revision--
	if sameMembers(selected, refs) {
		t.Fatal("accepted stale revision")
	}
	for _, dates := range [][]string{
		{""}, {"2026-9-30"}, {"2026-09-31"}, {"2026-09-30", "2026-10-21"}, {"2026-10-14", "2026-10-14"},
	} {
		if _, err := departmentEventsOnDates(events, dates); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("dates %q: expected invalid argument, got %v", dates, err)
		}
	}
}
