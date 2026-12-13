package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestMakeupGridChecksEachDateAndStart(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	if err := db.Exec(`INSERT INTO events
		(id, revision, status, term_id, subject_id, type, audiences, instructor_id, date, start_minute,
		 duration_minutes, room_id, author_id, created_at, updated_at) VALUES
		('lesson',1,2,?,'subject',2,'[{"Group":"301"},{"Group":"402"}]','teacher','2026-12-22',510,45,'a','head',now(),now()),
		('conflict',1,2,?,'subject',2,'[{"Group":"301","Subgroup":"1"}]','teacher-2','2026-12-21',555,45,'a','head',now(),now())`, item.TermId, item.TermId).Error; err != nil {
		t.Fatal(err)
	}
	req := &rpc.DepartmentMakeupRequest{
		DepartmentId: plannerDepartment, TermId: item.TermId, InstructorId: "teacher", RoomId: "b",
		StartWeek: 2, GridWeek: 4, GridStarts: []int32{620, 510, 660, 510}, Hours: 2, Recurrence: enums.Recurrence_RECURRENCE_EVEN,
	}
	grid, err := client.DepartmentMakeup(ctx, signed(req, as("head")))
	if err != nil || len(grid.Msg.Days) != 18 || grid.Msg.Confirmation != "" || !slices.Equal(grid.Msg.Groups, []string{"301", "402"}) {
		t.Fatalf("read-only grid: %v, %v", grid, err)
	}
	days := grid.Msg.Days
	if days[0].Date != "2026-12-21" || days[0].StartMinute != 510 || !slices.Equal(days[0].BusyGroups, []string{"301"}) || days[0].Blocker != "" ||
		days[1].StartMinute != 620 || days[1].Blocker == "" || len(days[1].BusyGroups) != 0 ||
		days[2].StartMinute != 660 || days[2].Blocker != "" || len(days[2].BusyGroups) != 0 ||
		days[3].Date != "2026-12-22" || days[3].StartMinute != 510 || days[3].Blocker == "" || len(days[3].BusyGroups) != 2 {
		t.Fatalf("incorrect availability by date and start: %v", days)
	}
	short := proto.CloneOf(req)
	short.Hours = 1
	one, err := client.DepartmentMakeup(ctx, signed(short, as("head")))
	if err != nil || len(one.Msg.Days[0].BusyGroups) != 0 {
		t.Fatalf("adjacent 45-minute slot: %v, %v", one, err)
	}
	series := proto.CloneOf(req)
	series.GridWeek, series.GridStarts, series.Weekday, series.StartMinute = 0, nil, 1, 510
	preview, err := client.DepartmentMakeup(ctx, signed(series, as("head")))
	if err != nil || len(preview.Msg.Days) != 2 || !proto.Equal(preview.Msg.Days[1], days[0]) || preview.Msg.Confirmation == "" {
		t.Fatalf("series does not match selected slot: %v, %v", preview, err)
	}
	for _, mutate := range []func(*rpc.DepartmentMakeupRequest){
		func(r *rpc.DepartmentMakeupRequest) { r.GridWeek = 3 },
		func(r *rpc.DepartmentMakeupRequest) { r.GridWeek = 6 },
		func(r *rpc.DepartmentMakeupRequest) { r.GridStarts = nil },
		func(r *rpc.DepartmentMakeupRequest) { r.GridStarts = []int32{510, 621} },
		func(r *rpc.DepartmentMakeupRequest) { r.GridStarts = make([]int32, 33) },
		func(r *rpc.DepartmentMakeupRequest) { r.Confirmation = preview.Msg.Confirmation },
	} {
		invalid := proto.CloneOf(req)
		mutate(invalid)
		if _, err := client.DepartmentMakeup(ctx, signed(invalid, as("head"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accepted invalid grid request: %v, %v", invalid, err)
		}
	}
}
