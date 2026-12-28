package grpc_test

import (
	"slices"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestLectureRosterWithoutReservedHall(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	const day = "2026-12-07"
	req := &rpc.WorkloadDay{
		WorkloadId: item.Id, Revision: item.Revision, DepartmentId: plannerDepartment, ExpectedAttendance: 19, Date: day,
		Repeat: &rpc.WorkloadRepeat{DateTo: day, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
	}
	office := as("scheduler")
	preview, err := client.GroupWeekFetch(ctx, signed(&rpc.GroupWeekFetchRequest{Day: req, PreviewStart: new(int32(510))}, office))
	if err != nil || len(preview.Msg.Days) != 1 || preview.Msg.Days[0].Slots[0].Blocker == "" {
		t.Fatalf("preview with 19 participants for a group of 20: %v, %v", preview, err)
	}
	place := &rpc.WorkloadPlaceRequest{Day: req, StartMinute: 510, SelectedDates: []string{day}, RequestId: "12345678-1000-4000-8000-000000000003"}
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("understated group size: %v", err)
	}
	direct := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, ExpectedAttendance: 19, Date: day}
	grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: direct, RoomId: "a", StartMinute: 510}, office))
	if err != nil || len(grid.Msg.Dates) != 1 || len(grid.Msg.Dates[0].Blockers) == 0 {
		t.Fatalf("direct placement preview: %v, %v", grid, err)
	}
	if _, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: direct, RoomId: "a", StartMinute: 510, RequestId: "12345678-1000-4000-8000-000000000004",
	}, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("understated direct placement: %v", err)
	}
	req.ExpectedAttendance = 21
	if _, err := client.WorkloadPlace(ctx, signed(place, office)); err != nil {
		t.Fatalf("manual attendance above the roster: %v", err)
	}
}

func TestPublishChecksAndStoresCurrentRoster(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	const day = "2026-12-07"
	room := &pb.Room{Id: "small", Site: &pb.Site{Id: "main"}, Name: "Лекционная", Capacity: 19, ClosesAt: 1140}
	saveRoom := func() {
		t.Helper()
		if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, f.as("admin"))); err != nil {
			t.Fatal(err)
		}
	}
	saveRoom()
	draft, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: []*pb.Audience{{Group: "301", Course: 3}},
		InstructorId: "teacher", RoomId: room.Id, ExpectedAttendance: 19, Date: day, StartMinute: new(int32(510)), DurationMinutes: 100,
	}}, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	e := draft.Msg.Events[0]
	publisher := f.as("publisher")
	capacity := func(i *pb.Issue) bool { return i.Type == enums.IssueType_ISSUE_TYPE_CAPACITY }
	check, err := f.EventCheckFetch(ctx, signed(&rpc.EventCheckFetchRequest{Id: e.Id}, publisher))
	if err != nil || !slices.ContainsFunc(check.Msg.Issues, capacity) {
		t.Fatalf("check: %v, %v", check, err)
	}
	req := &rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}
	result, err := f.EventPublish(ctx, signed(req, publisher))
	if err != nil || len(result.Msg.Events) != 0 || !slices.ContainsFunc(result.Msg.Issues, capacity) {
		t.Fatalf("undersized room: %v, %v", result, err)
	}
	room.Capacity = 20
	saveRoom()
	result, err = f.EventPublish(ctx, signed(req, publisher))
	if err != nil || len(result.Msg.Events) != 1 || result.Msg.Events[0].Details.ExpectedAttendance != 20 {
		t.Fatalf("exact capacity: %v, %v", result, err)
	}
	stored, err := storage.New(f.db).Event(ctx, e.Id)
	if err != nil || stored.ExpectedAttendance != 20 || stored.Status != enums.EventStatus_EVENT_STATUS_PUBLISHED {
		t.Fatalf("published attendance: %v, %v", stored, err)
	}
}

func TestLabSlotsAndPublicationUseRosterFloor(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	const day = "2026-12-07"
	details := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_LAB,
		Audiences:    []*pb.Audience{{Group: "301", Course: 3}, {Group: "402", Course: 4}},
		InstructorId: "teacher", RoomId: "a214", DurationMinutes: 100, ExpectedAttendance: 30,
	}
	slots, err := f.SlotsFetch(ctx, signed(&rpc.SlotsFetchRequest{Details: details, DateFrom: day, DateTo: day}, f.as("scheduler")))
	capacity := func(i *pb.Issue) bool { return i.Type == enums.IssueType_ISSUE_TYPE_CAPACITY }
	if err != nil || len(slots.Msg.Slots) != 0 || !slices.ContainsFunc(slots.Msg.Issues, capacity) {
		t.Fatalf("slot for 32 students in 30 seats: %v, %v", slots, err)
	}
	details.Date, details.StartMinute = day, new(int32(510))
	draft, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: details}, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	e := draft.Msg.Events[0]
	pub, err := f.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}, f.as("publisher")))
	if err != nil || len(pub.Msg.Events) != 0 || !slices.ContainsFunc(pub.Msg.Issues, capacity) {
		t.Fatalf("publication for 32 students in 30 seats: %v, %v", pub, err)
	}
}

func TestLabMoveRechecksSubgroupOnTargetDate(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	admin := f.as("admin")
	const first, target = "2027-01-18", "2027-01-19"
	room := &pb.Room{Id: "lab", Site: &pb.Site{Id: "main"}, Name: "Лаборатория", Capacity: 13, OpensAt: 480, ClosesAt: 1140}
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, admin)); err != nil {
		t.Fatal(err)
	}
	for i, from := range []string{first, target} {
		_, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
			RecordBook: []string{"1024001", "1024002"}[i], Group: "301", Subgroup: "move", DateFrom: from, DateTo: target,
		}}, admin))
		if err != nil {
			t.Fatal(err)
		}
	}
	res, err := f.saveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_LAB, DateFrom: first, DateTo: target,
		Audiences: []*pb.Audience{{Group: "301", Subgroup: "move", Course: 3}, {Group: "402", Course: 4}}, PlannedHours: 4, HoursPerClass: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	item := res.Msg.Item
	placed, err := f.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: first}, RoomId: room.Id, StartMinute: 510,
		RequestId: "c13ac268-0e55-458d-a81a-000000000022",
	}, admin))
	if err != nil {
		t.Fatal(err)
	}
	id := placed.Msg.EventId
	rev := assignPlacedInstructor(t, f, f.as("scheduler"), id, first)
	pub, err := f.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: rev}, admin))
	if err != nil || len(pub.Msg.Events) != 1 || pub.Msg.Events[0].Details.ExpectedAttendance != 13 {
		t.Fatalf("publish: %v, %v", pub, err)
	}
	options, err := f.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		EventId: id, Type: enums.ChangeType_CHANGE_TYPE_MOVE, Date: target, DirectMove: true,
	}, admin))
	if err != nil || len(options.Msg.Slots) == 0 || slices.ContainsFunc(options.Msg.Slots, func(s *rpc.ChangeSlot) bool {
		return slices.Contains(s.RoomIds, room.Id)
	}) {
		t.Fatalf("move options: %v, %v", options, err)
	}
	move := &rpc.EventMoveRequest{EventId: id, Revision: rev + 1, Date: target, StartMinute: new(int32(510)), RoomId: room.Id, Reason: "Практика"}
	blocked, err := f.EventMove(ctx, signed(move, admin))
	if err != nil || blocked.Msg.Event != nil || !slices.ContainsFunc(blocked.Msg.Issues, func(i *pb.Issue) bool {
		return i.Type == enums.IssueType_ISSUE_TYPE_CAPACITY
	}) {
		t.Fatalf("move for 14 students into 13 seats: %v, %v", blocked, err)
	}
	move.RoomId = "a214"
	moved, err := f.EventMove(ctx, signed(move, admin))
	if err != nil || moved.Msg.GetEvent().GetDetails().GetExpectedAttendance() != 14 {
		t.Fatalf("move to larger room: %v, %v", moved, err)
	}
}

func TestWholeGroupLectureDuringSubgroupHolidays(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	const day = "2026-12-07"
	period := &pb.AcademicPeriod{
		Id: "holidays-301-1", TermId: "term", Audience: &pb.Audience{Group: "301", Subgroup: "1", Course: 3},
		Type: enums.PeriodType_PERIOD_TYPE_HOLIDAYS, DateFrom: day, DateTo: "2026-12-12",
	}
	if _, err := f.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Periods: []*pb.AcademicPeriod{period}}}, f.as("admin"))); err != nil {
		t.Fatal(err)
	}
	input := &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_LECTURE, Audiences: []*pb.Audience{{Group: "301", Course: 3}},
		InstructorId: "teacher", RoomId: "a214", ExpectedAttendance: 20, Date: day, StartMinute: new(int32(510)), DurationMinutes: 100,
	}
	draft, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: input}, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	e := draft.Msg.Events[0]
	pub, err := f.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}, f.as("publisher")))
	if err != nil || len(pub.Msg.Events) != 0 || !slices.ContainsFunc(pub.Msg.Issues, func(i *pb.Issue) bool {
		return i.Type == enums.IssueType_ISSUE_TYPE_AVAILABILITY && i.Message == "301: подгруппа 1 · в этот день по учебному графику каникулы"
	}) {
		t.Fatalf("whole-group lecture during subgroup holidays: %v, %v", pub, err)
	}
	input.Audiences[0].Subgroup = "2"
	saved, err := f.EventSave(ctx, signed(&rpc.EventSaveRequest{Id: e.Id, Revision: e.Revision, Details: input}, f.as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	pub, err = f.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: e.Id, Revision: saved.Msg.Events[0].Revision}, f.as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("independent subgroup: %v, %v", pub, err)
	}
}
