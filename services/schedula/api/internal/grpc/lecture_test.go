package grpc_test

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestPlacementAttendance(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	for _, student := range []struct{ recordBook, until string }{
		{"1024001", "2026-12-17"}, {"1024002", "2026-12-24"},
	} {
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
			RecordBook: student.recordBook, Group: "301", Subgroup: "1", DateFrom: "2026-12-17", DateTo: student.until,
		}}, client.as("admin")))
		if err != nil {
			t.Fatal(err)
		}
	}
	saved, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LAB,
		Audiences: []*pb.Audience{{Group: "301", Subgroup: "1", Course: 3}, {Group: "402", Course: 4}},
		DateFrom:  "2026-12-17", DateTo: "2026-12-25", PlannedHours: 4, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	item := saved.Msg.Item
	day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision}
	t.Run("lecture selection by subject and date", func(t *testing.T) {
		lecture := proto.CloneOf(item)
		lecture.Id, lecture.Revision = "", 0
		lecture.Type = scheduleenum.EventType_EVENT_TYPE_LECTURE
		created, err := client.saveWorkload(ctx, lecture)
		if err != nil {
			t.Fatal(err)
		}
		lecture.Audiences = []*pb.Audience{{Group: "301", Course: 3}}
		lecture.DateFrom = "2026-12-18"
		second, err := client.saveWorkload(ctx, lecture)
		if err != nil {
			t.Fatal(err)
		}
		for _, check := range []struct {
			date       string
			want       int32
			audiences  []int32
			allPeriods bool
		}{
			{"2026-12-17", 14, []int32{2, 12}, false},
			{"2026-12-24", 13, []int32{1, 12}, false},
			{"2026-12-25", 0, []int32{0, 12}, false},
			{"2026-12-16", 0, nil, false},
			{"2026-12-16", 0, []int32{0, 12}, true},
		} {
			filter := &rpc.LectureWorkloadFilter{SubjectId: item.SubjectId, Date: check.date, IncludeAllPeriods: check.allPeriods}
			res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId, Lecture: filter}, client.as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			found, foundSecond := false, false
			for _, row := range res.Msg.Items {
				if row.Type != lecture.Type || row.SubjectId != filter.SubjectId {
					t.Fatalf("unexpected lecture candidate %v", row)
				}
				if row.Id == created.Msg.Item.Id {
					found = true
					if row.ExpectedAttendance != check.want {
						t.Fatalf("attendance on %s: got %d, want %d", check.date, row.ExpectedAttendance, check.want)
					}
					if !slices.Equal(row.AudienceAttendance, check.audiences) {
						t.Fatalf("attendance by audience on %s: got %v, want %v", check.date, row.AudienceAttendance, check.audiences)
					}
				}
				if row.Id == second.Msg.Item.Id {
					foundSecond = true
					if row.ExpectedAttendance != 20 || !slices.Equal(row.AudienceAttendance, []int32{20}) {
						t.Fatalf("attendance of whole group: %v", row)
					}
				}
			}
			if foundSecond != (check.allPeriods || check.date >= lecture.DateFrom) {
				t.Fatalf("second lecture present = %t for %v", foundSecond, filter)
			}
			if found != (check.audiences != nil) {
				t.Fatalf("lecture present = %t for %v", found, filter)
			}
		}
	})
	grid := func(want int32) {
		t.Helper()
		result, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: day}, client.as("scheduler")))
		if err != nil || result.Msg.ExpectedAttendance != want {
			t.Fatalf("attendance on %s: %v, %v; want %d participants", day.Date, result, err, want)
		}
	}
	day.Date = "2026-12-24"
	grid(13)
	day.Date = "2026-12-25"
	grid(0)
	day.ExpectedAttendance = 15
	grid(15)
	day.ExpectedAttendance = 0
	day.Date = "2026-12-17"
	day.Repeat = &rpc.WorkloadRepeat{DateTo: "2026-12-24", Weekday: 4, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}
	grid(14)
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: day, RoomId: "a214", StartMinute: 510, RequestId: "41d4241f-87fb-479f-b547-bc14ec16b36f",
		SelectedDates: []string{"2026-12-17", "2026-12-24"},
	}, client.as("scheduler")))
	if err != nil || len(placed.Msg.EventIds) != 2 {
		t.Fatalf("place a series with automatic attendance: %v, %v", placed, err)
	}
	for i, id := range placed.Msg.EventIds {
		event, err := storage.New(client.db).Event(ctx, id)
		if want := []int32{14, 13}[i]; err != nil || event.ExpectedAttendance != want {
			t.Fatalf("saved attendance: %d, %v; want %d", event.ExpectedAttendance, err, want)
		}
	}
}

func TestLectureMoveRechecksRoster(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	room := &pb.Room{Id: "move-roster", Site: &pb.Site{Id: "main"}, Name: "Проверка переноса", Capacity: 13, OpensAt: 480, ClosesAt: 1140}
	saveRoom := func(capacity int32) {
		room.Capacity = capacity
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, client.as("admin")))
		if err != nil {
			t.Fatal(err)
		}
	}
	saveRoom(13)
	// Use the dated assignments set up explicitly for this example.
	assign := func(book, from, to string) {
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
			RecordBook: book, Group: "301", Subgroup: "move", DateFrom: from, DateTo: to,
		}}, client.as("admin")))
		if err != nil {
			t.Fatal(err)
		}
	}
	first, target := "2027-01-18", "2027-01-19"
	assign("1024001", first, target)
	row := func(group, subgroup string, course int32) *rpc.WorkloadItem {
		res, err := client.saveWorkload(ctx, &rpc.WorkloadItem{TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			DateFrom: first, DateTo: target, Audiences: []*pb.Audience{{Group: group, Subgroup: subgroup, Course: course}}, PlannedHours: 4, HoursPerClass: 2})
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Item
	}
	a, b := row("301", "move", 3), row("402", "", 4)
	place, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{Day: &rpc.WorkloadDay{WorkloadId: a.Id, Revision: a.Revision, Date: first,
		AdditionalWorkloads: []*rpc.WorkloadRef{{Id: b.Id, Revision: b.Revision}}}, RoomId: room.Id, StartMinute: 510, RequestId: "c13ac268-0e55-458d-a81a-000000000021"}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	id := place.Msg.EventId
	revision := assignPlacedInstructor(t, client, client.as("scheduler"), id, first)
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, client.as("admin")))
	if err != nil || len(pub.Msg.Events) != 1 || pub.Msg.Events[0].Details.ExpectedAttendance != 13 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	req := &rpc.ChangeCreateRequest{EventId: id, Revision: revision + 1, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Date: target, StartMinute: new(int32(510)), Reason: "Проверка переноса"}
	saveRoom(12)
	blocked, err := client.ChangeCreate(ctx, signed(req, client.as("admin")))
	if err != nil || blocked.Msg.Change != nil || !slices.ContainsFunc(blocked.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
		t.Fatalf("submission skipped capacity: %v %v", blocked, err)
	}
	saveRoom(13)
	proposal, err := client.ChangeCreate(ctx, signed(req, client.as("admin")))
	if err != nil || proposal.Msg.GetChange().GetAfter().GetDetails().GetExpectedAttendance() != 13 {
		t.Fatalf("proposal: %v %v", proposal, err)
	}
	decision := &rpc.ChangeDecideRequest{Id: proposal.Msg.Change.Id, Approve: true, ReviewStep: proposal.Msg.Change.ReviewStep}
	for _, reviewer := range []string{"kafedra-reviewer", "deanery-reviewer", "other-deanery"} {
		result, err := client.ChangeDecide(ctx, signed(decision, client.as(reviewer)))
		if err != nil || result.Msg.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING {
			t.Fatalf("%s could not forward lecture move: %v %v", reviewer, result, err)
		}
		decision.ReviewStep = result.Msg.Change.ReviewStep
	}
	assign("1024002", target, target)
	result, err := client.ChangeDecide(ctx, signed(decision, client.as("reviewer")))
	if err != nil || result.Msg.Change != nil || !slices.ContainsFunc(result.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
		t.Fatalf("approval skipped new roster: %v %v", result, err)
	}
	persisted, err := storage.New(client.db).Event(ctx, id)
	if err != nil || persisted.Revision != req.Revision || persisted.Date.Format(time.DateOnly) != first || persisted.ExpectedAttendance != 13 {
		t.Fatalf("failed move changed event: %v %v", persisted, err)
	}
	saveRoom(14)
	result, err = client.ChangeDecide(ctx, signed(decision, client.as("reviewer")))
	if err != nil || result.Msg.GetChange().GetAfter().GetDetails().GetExpectedAttendance() != 14 {
		t.Fatalf("approval did not update snapshot: %v %v", result, err)
	}
	persisted, err = storage.New(client.db).Event(ctx, id)
	if err != nil || persisted.Revision != req.Revision+1 || persisted.Date.Format(time.DateOnly) != target || persisted.ExpectedAttendance != 14 {
		t.Fatalf("approved move: %v %v", persisted, err)
	}
	history, err := storage.New(client.db).Change(ctx, decision.Id)
	if err != nil || history.After.ExpectedAttendance != 14 || history.Before.ExpectedAttendance != 13 {
		t.Fatalf("history: %v %v", history, err)
	}
	t.Run("legacy lecture uses exact capacity for the larger count", func(t *testing.T) {
		// Rows that predate migration 00010 have an estimate but no source.
		if err := client.db.Model(&models.Event{}).Where("id = ?", id).Updates(map[string]any{"attendance_override": nil, "expected_attendance": 30}).Error; err != nil {
			t.Fatal(err)
		}
		revision := req.Revision + 1
		for _, step := range []struct {
			date     string
			extra    int
			required int32
		}{{first, 12, 30}, {target, 21, 35}} {
			date, err := time.Parse(time.DateOnly, step.date)
			if err != nil {
				t.Fatal(err)
			}
			var extra []models.SubgroupMembership
			for i := 0; i < step.extra; i++ {
				extra = append(extra, models.SubgroupMembership{StudentID: fmt.Sprintf("legacy-%d", i), Group: "301", Subgroup: "move", DateFrom: date, DateTo: date})
			}
			if err := client.db.Create(&extra).Error; err != nil {
				t.Fatal(err)
			}
			move := &rpc.EventMoveRequest{EventId: id, Revision: revision, Date: step.date, StartMinute: new(int32(510)), RoomId: room.Id, Reason: "Проверка старого занятия"}
			saveRoom(step.required - 1)
			denied, err := client.EventMove(ctx, signed(move, client.as("admin")))
			if err != nil || denied.Msg.Event != nil || !slices.ContainsFunc(denied.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
				t.Fatalf("insufficient legacy capacity: %v %v", denied, err)
			}
			saveRoom(step.required)
			moved, err := client.EventMove(ctx, signed(move, client.as("admin")))
			if err != nil || moved.Msg.GetEvent().GetId() != id || moved.Msg.Event.Details.ExpectedAttendance != step.required {
				t.Fatalf("exact legacy capacity: %v %v", moved, err)
			}
			revision = moved.Msg.Event.Revision
		}
	})
}

func TestLectureStreamCharges(t *testing.T) {
	client := newWorkloadFixture(t)
	ctx := t.Context()
	makeRow := func(group string, course, planned int32) *rpc.WorkloadItem {
		result, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: group, Course: course}}, DateFrom: "2027-01-13", DateTo: "2027-01-31",
			PlannedHours: planned, HoursPerClass: 2,
		})
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg.Item
	}
	first, second := makeRow("301", 3, 6), makeRow("402", 4, 4)
	ref := func(row *rpc.WorkloadItem) *rpc.WorkloadRef {
		return &rpc.WorkloadRef{Id: row.Id, Revision: row.Revision}
	}
	day := &rpc.WorkloadDay{WorkloadId: first.Id, Revision: first.Revision, AdditionalWorkloads: []*rpc.WorkloadRef{ref(second)},
		Date: "2027-01-14", Repeat: &rpc.WorkloadRepeat{DateTo: "2027-01-28", Weekday: 4, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}}
	request := &rpc.WorkloadGridFetchRequest{Day: day, RoomId: "a214", StartMinute: 510}
	grid, err := client.WorkloadGridFetch(ctx, signed(request, client.as("admin")))
	if err != nil || grid.Msg.ExpectedAttendance != 32 || len(grid.Msg.SelectedItems) != 2 || len(grid.Msg.Dates) != 3 || len(grid.Msg.Dates[0].Blockers) == 0 {
		t.Fatalf("32 students cannot use a 30-seat room: %v, %v", grid, err)
	}
	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{
		{Id: "stream-room", Site: &pb.Site{Id: "main"}, Name: "Поточная", Capacity: 32, OpensAt: 480, ClosesAt: 1140},
	}}}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	request.RoomId = "stream-room"
	grid, err = client.WorkloadGridFetch(ctx, signed(request, client.as("admin")))
	if err != nil || len(grid.Msg.Dates[0].Blockers) > 0 {
		t.Fatalf("room with exactly 32 seats: %v, %v", grid, err)
	}
	place := &rpc.WorkloadPlaceRequest{Day: day, RoomId: request.RoomId, StartMinute: 510,
		SelectedDates: []string{"2027-01-14", "2027-01-21", "2027-01-28"}, RequestId: "cb2b67d3-c5aa-43d9-ba00-000000000001"}
	if _, err := client.WorkloadPlace(ctx, signed(place, client.as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("overspent second workload: %v", err)
	}
	place.SelectedDates = place.SelectedDates[:2]
	day.AdditionalWorkloads[0].Revision++
	if _, err := client.WorkloadPlace(ctx, signed(place, client.as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted stale workload: %v", err)
	}
	day.AdditionalWorkloads[0] = ref(first)
	if _, err := client.WorkloadPlace(ctx, signed(place, client.as("admin"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("accepted duplicate workload: %v", err)
	}
	day.AdditionalWorkloads[0] = ref(second)
	// Another planner occupies only the second date after this series preview.
	other, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day:    &rpc.WorkloadDay{WorkloadId: second.Id, Revision: second.Revision, Date: "2027-01-21"},
		RoomId: "a214", StartMinute: 510, RequestId: "cb2b67d3-c5aa-43d9-ba00-000000000002",
	}, client.as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.WorkloadPlace(ctx, signed(place, client.as("admin"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("accepted new conflict on second date: %v", err)
	}
	after, err := client.WorkloadGridFetch(ctx, signed(request, client.as("admin")))
	if err != nil || len(after.Msg.Dates[0].Blockers) != 0 || len(after.Msg.Dates[1].Blockers) == 0 ||
		after.Msg.SelectedItems[0].DraftHours != 0 || after.Msg.SelectedItems[1].DraftHours != 2 {
		t.Fatalf("series failure leaked a draft or charge: %v, %v", after, err)
	}
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: other.Msg.EventId, Revision: 1}, client.as("admin"))); err != nil {
		t.Fatal(err)
	}
	placed, err := client.WorkloadPlace(ctx, signed(place, client.as("admin")))
	if err != nil || len(placed.Msg.EventIds) != 2 {
		t.Fatalf("place two common lectures: %v, %v", placed, err)
	}
	day.WorkloadId, day.AdditionalWorkloads[0] = second.Id, ref(first)
	again, err := client.WorkloadPlace(ctx, signed(place, client.as("admin")))
	if err != nil || !slices.Equal(again.Msg.EventIds, placed.Msg.EventIds) {
		t.Fatalf("reordered replay: %v, %v", again, err)
	}
	checkHours := func(drafts, published int32) {
		t.Helper()
		reply, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: placed.Msg.EventIds[1]}, client.as("admin")))
		if err != nil || len(reply.Msg.Workload.Items) != 2 || reply.Msg.Workload.PlacementHours != 2 {
			t.Fatalf("shared card: %v, %v", reply, err)
		}
		for _, row := range reply.Msg.Workload.Items {
			if row.DraftHours != drafts || row.PublishedHours != published {
				t.Fatalf("wrong workload balance: %v", row)
			}
		}
	}
	checkHours(4, 0)
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: placed.Msg.EventIds[0], Revision: 1}, client.as("admin"))); err != nil {
		t.Fatal(err)
	}
	checkHours(2, 0)
	id := placed.Msg.EventIds[1]
	revision := assignPlacedInstructor(t, client, client.as("scheduler"), id, "2027-01-21")
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, client.as("admin")))
	if err != nil || len(pub.Msg.Events) != 1 || len(pub.Msg.Events[0].Details.Audiences) != 2 {
		t.Fatalf("publish shared event: %v, %v", pub, err)
	}
	checkHours(0, 2)
	moved, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{EventId: id, Revision: revision + 1, Date: "2027-01-22",
		StartMinute: new(int32(510)), RoomId: request.RoomId, Reason: "Перенос"}, client.as("admin")))
	if err != nil || moved.Msg.GetEvent().GetId() != id {
		t.Fatalf("move: %v, %v", moved, err)
	}
	checkHours(0, 2)
	if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{EventId: id, Revision: revision + 2, Reason: "Отмена"}, client.as("admin"))); err != nil {
		t.Fatal(err)
	}
	checkHours(0, 0)
}
