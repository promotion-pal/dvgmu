package grpc_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/service"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestLectureHallPlacement(t *testing.T) {
	const (
		first = "2026-12-07"
		last  = "2026-12-14"
		start = 630
	)
	client := newWorkloadFixture(t, func(svc *service.Service) {
		svc.SetLectureHalls([]string{"hall-large", "hall-booked", "hall-small", "hall-fit", "a214", "schedula-remote", "hall-missing"})
	})
	ctx := t.Context()
	office, head, admin := client.as("scheduler"), client.as("head"), client.as("admin")
	room := func(id string, capacity int32) *pb.Room {
		return &pb.Room{Id: id, Name: id, Site: &pb.Site{Id: "main"}, Capacity: capacity, OpensAt: 480, ClosesAt: 1140}
	}
	booking := func(id, roomID, date string) *pb.Booking {
		return &pb.Booking{Id: id, Title: "Бронь", RoomId: roomID, Date: date, StartMinute: start, DurationMinutes: 45}
	}
	saveCatalog := func(catalog *pb.Catalog) {
		t.Helper()
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, admin)); err != nil {
			t.Fatal(err)
		}
	}
	saveCatalog(&pb.Catalog{
		Rooms:    []*pb.Room{room("hall-small", 19), room("hall-booked", 26), room("hall-fit", 30), room("hall-large", 40), room("other", 100)},
		Bookings: []*pb.Booking{booking("booked-last", "hall-booked", last)},
	})
	if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{
		Assigned: true, Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: "a214"},
	}, office)); err != nil {
		t.Fatal(err)
	}

	workload := func(group string, course int32, kind enums.EventType) *rpc.WorkloadDay {
		t.Helper()
		saved, err := client.saveWorkload(ctx, &rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: kind,
			Audiences:    []*pb.Audience{{Group: group, Course: course}},
			PlannedHours: 4, HoursPerClass: 2, DateFrom: first, DateTo: last,
		})
		if err != nil {
			t.Fatal(err)
		}
		return &rpc.WorkloadDay{
			WorkloadId: saved.Msg.Item.Id, Revision: saved.Msg.Item.Revision, Date: first, DepartmentId: plannerDepartment,
			Repeat: &rpc.WorkloadRepeat{DateTo: last, Weekday: 1, Recurrence: enums.Recurrence_RECURRENCE_WEEKLY},
		}
	}
	day := workload("301", 3, enums.EventType_EVENT_TYPE_LECTURE)
	dates := []string{first, last}
	preview := &rpc.LectureHallsFetchRequest{Day: day, SelectedDates: dates, StartMinute: start}
	if _, err := client.LectureHallsFetch(ctx, signed(preview, head)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("department accessed room preview: %v", err)
	}
	fetch := func(t *testing.T) *rpc.LectureHallsFetchResponse {
		t.Helper()
		result, err := client.LectureHallsFetch(ctx, signed(preview, office))
		if err != nil {
			t.Fatal(err)
		}
		want := []string{"hall-small", "hall-booked", "hall-fit", "hall-large"}
		if len(result.Msg.Options) != len(want) {
			t.Fatalf("room pool: %v", result.Msg.Options)
		}
		for i, opt := range result.Msg.Options {
			if opt.GetRoom().GetId() != want[i] || len(opt.Dates) != 2 || opt.Dates[0].Date != first || opt.Dates[1].Date != last {
				t.Fatalf("room option %d: %v", i, opt)
			}
		}
		return result.Msg
	}
	options := fetch(t)
	if options.RecommendedRoomId != "hall-fit" || len(options.Options[0].Dates[0].Blockers) == 0 ||
		len(options.Options[1].Dates[0].Blockers) != 0 || len(options.Options[1].Dates[1].Blockers) == 0 ||
		len(options.Options[2].Dates[0].Blockers)+len(options.Options[2].Dates[1].Blockers) != 0 {
		t.Fatalf("capacity and date-specific booking: %v", options)
	}

	requestNo := 0
	request := func(workload *rpc.WorkloadDay, roomID string) *rpc.WorkloadPlaceRequest {
		requestNo++
		return &rpc.WorkloadPlaceRequest{
			Day: workload, RoomId: roomID, SelectedDates: dates, StartMinute: start,
			RequestId: fmt.Sprintf("12a45678-1000-4000-8000-%012d", requestNo),
		}
	}
	place := func(in *rpc.WorkloadPlaceRequest) (*rpc.WorkloadPlaceResponse, error) {
		result, err := client.WorkloadPlace(ctx, signed(in, office))
		if err != nil {
			return nil, err
		}
		return result.Msg, nil
	}
	t.Run("a manual count cannot understate the lecture roster", func(t *testing.T) {
		const attendanceBlocker = "Указанная численность меньше числа студентов в выбранных группах"
		day.ExpectedAttendance = 19
		defer func() { day.ExpectedAttendance = 0 }()
		options := fetch(t)
		if options.RecommendedRoomId != "" {
			t.Fatalf("understated attendance produced a recommendation: %v", options)
		}
		for _, room := range options.Options {
			for _, date := range room.Dates {
				if !slices.Contains(date.Blockers, attendanceBlocker) {
					t.Fatalf("missing attendance blocker for %s: %v", room.Room.Id, date)
				}
			}
		}
		for _, room := range []string{"hall-small", "hall-large"} {
			if _, err := place(request(day, room)); connect.CodeOf(err) != connect.CodeFailedPrecondition ||
				!strings.Contains(err.Error(), attendanceBlocker) {
				t.Fatalf("understated attendance was accepted for %s: %v", room, err)
			}
		}
	})
	for _, forged := range []string{"other", "a214"} {
		if _, err := place(request(day, forged)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("forged room %s: %v", forged, err)
		}
	}
	saveCatalog(&pb.Catalog{Bookings: []*pb.Booking{booking("new-booking", "hall-fit", first)}})
	if _, err := place(request(day, options.RecommendedRoomId)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("used a room booked after preview: %v", err)
	}
	if options = fetch(t); options.RecommendedRoomId != "hall-large" || len(options.Options[2].Dates[0].Blockers) == 0 {
		t.Fatalf("refreshed recommendation: %v", options)
	}
	other := workload("402", 4, enums.EventType_EVENT_TYPE_LECTURE)
	type attempt struct {
		input  *rpc.WorkloadPlaceRequest
		placed *rpc.WorkloadPlaceResponse
		err    error
	}
	startBoth := make(chan struct{})
	attempts := make(chan attempt, 2)
	for _, input := range []*rpc.WorkloadPlaceRequest{request(day, options.RecommendedRoomId), request(other, options.RecommendedRoomId)} {
		go func() {
			<-startBoth
			placed, err := place(input)
			attempts <- attempt{input: input, placed: placed, err: err}
		}()
	}
	close(startBoth)
	var winner, rejected attempt
	for range 2 {
		result := <-attempts
		switch {
		case result.err == nil && winner.input == nil && len(result.placed.EventIds) == 2:
			winner = result
		case connect.CodeOf(result.err) == connect.CodeFailedPrecondition && rejected.input == nil:
			rejected = result
		default:
			t.Fatalf("expected one successful concurrent reservation: %v, %v", result.placed, result.err)
		}
	}
	placed := winner.placed
	preview.Day = rejected.input.Day
	occupiedGroup := "301"
	if winner.input.Day == other {
		occupiedGroup = "402"
	}
	options = fetch(t)
	if !slices.ContainsFunc(options.Options[3].Dates[0].Blockers, func(blocker string) bool {
		return strings.Contains(blocker, "группа "+occupiedGroup)
	}) {
		t.Fatalf("the occupied hall should show the conflicting group's name: %v", options)
	}
	replayed, err := place(winner.input)
	if err != nil || !slices.Equal(placed.EventIds, replayed.EventIds) {
		t.Fatalf("replayed hall reservation: %v, %v", replayed, err)
	}
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Bookings: []*pb.Booking{booking("double-booking", "hall-large", first)},
	}}, admin)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("booking overlapped a reserved draft: %v", err)
	}
	if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_PRACTICE,
		Audiences: []*pb.Audience{{Group: "303", Course: 3}}, ExpectedAttendance: 10,
		Date: first, StartMinute: new(int32(start)), DurationMinutes: 45, RoomId: "hall-large",
	}}, office)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("manual draft overlapped a reserved hall: %v", err)
	}

	board := &rpc.DepartmentBoardFetchRequest{DepartmentId: plannerDepartment, TermId: "term", MinBreak: 10, LessonId: placed.EventId}
	lesson := func() *rpc.DepartmentLesson {
		t.Helper()
		res, err := client.DepartmentBoardFetch(ctx, signed(board, head))
		if err != nil || len(res.Msg.Lessons) != 1 || len(res.Msg.Lessons[0].Events) != 2 {
			t.Fatalf("department lesson: %v, %v", res, err)
		}
		return res.Msg.Lessons[0]
	}
	locked := lesson()
	if len(locked.Rooms) != 0 || len(locked.Instructors) == 0 {
		t.Fatalf("options for locked lecture: %v", locked)
	}
	assign := &rpc.DepartmentAssignRequest{Board: board}
	for _, event := range locked.Events {
		if !event.GetLectureHallAssigned() || event.GetRoom().GetId() != "hall-large" || event.GetDetails().GetRoomId() != "hall-large" {
			t.Fatalf("locked room hidden from department: %v", event)
		}
		assign.Members = append(assign.Members, &rpc.WorkloadRef{Id: event.Id, Revision: event.Revision})
	}
	for _, replacement := range []string{"a214", ""} {
		assign.Resource = &rpc.DepartmentAssignRequest_RoomId{RoomId: replacement}
		if _, err := client.DepartmentAssign(ctx, signed(assign, head)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("department changed locked room to %q: %v", replacement, err)
		}
	}
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, head)); err != nil {
		t.Fatalf("assign instructor to locked lecture: %v", err)
	}
	assigned := lesson().Events
	for _, event := range assigned {
		if !event.GetLectureHallAssigned() || event.GetRoom().GetId() != "hall-large" || event.GetDetails().GetInstructorId() != "teacher" {
			t.Fatalf("instructor assignment lost hall reservation: %v", event)
		}
	}
	published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
		Id: assigned[0].Id, Revision: assigned[0].Revision, Series: true,
	}, client.as("publisher")))
	if err != nil || len(published.Msg.Events) != 2 {
		t.Fatalf("publish reserved lecture: %v, %v", published, err)
	}
	publishedBoard, err := client.DepartmentBoardFetch(ctx, signed(board, head))
	if err != nil || len(publishedBoard.Msg.PublishedEvents) != 2 ||
		slices.ContainsFunc(publishedBoard.Msg.PublishedEvents, func(event *pb.Event) bool {
			return !event.GetLectureHallAssigned() || event.GetRoom().GetId() != "hall-large"
		}) {
		t.Fatalf("reserved room after publication: %v, %v", publishedBoard, err)
	}
	firstPublished := published.Msg.Events[0]
	if _, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: firstPublished.Id, Revision: firstPublished.Revision, RequestingDepartmentId: plannerDepartment,
		Type: enums.ChangeType_CHANGE_TYPE_MOVE, Date: first, StartMinute: new(int32(start + 120)),
		RoomId: "a214", Reason: "Проверка закрепления зала",
	}, head)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("department changed published reservation: %v", err)
	}
	if _, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: firstPublished.Id, Revision: firstPublished.Revision, Type: enums.ChangeType_CHANGE_TYPE_ROOM,
		RoomId: "a214", Reason: "Проверка закрепления зала",
	}, client.as("teacher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("teacher changed published reservation: %v", err)
	}
	moved, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{
		EventId: firstPublished.Id, Revision: firstPublished.Revision, Date: firstPublished.Details.Date,
		StartMinute: new(int32(start + 120)), RoomId: "hall-large", Reason: "Перенос лекции",
	}, client.as("publisher")))
	if err != nil || !moved.Msg.Event.GetLectureHallAssigned() || moved.Msg.Event.GetRoom().GetId() != "hall-large" {
		t.Fatalf("same-hall move lost the reservation: %v, %v", moved, err)
	}
	saveCatalog(&pb.Catalog{Bookings: []*pb.Booking{booking("released-hall-time", "hall-large", firstPublished.Details.Date)}})

	fallback, err := place(request(rejected.input.Day, ""))
	if err != nil {
		t.Fatalf("place without hall: %v", err)
	}
	board.LessonId = fallback.EventId
	assign.Members = nil
	unlocked := lesson()
	if len(unlocked.Rooms) != 1 || unlocked.Rooms[0].Id != "a214" {
		t.Fatalf("department rooms unavailable for fallback: %v", unlocked)
	}
	for _, event := range unlocked.Events {
		if event.GetLectureHallAssigned() || event.Room != nil {
			t.Fatalf("unexpected room for fallback: %v", event)
		}
		assign.Members = append(assign.Members, &rpc.WorkloadRef{Id: event.Id, Revision: event.Revision})
	}
	assign.Resource = &rpc.DepartmentAssignRequest_RoomId{RoomId: "a214"}
	if _, err := client.DepartmentAssign(ctx, signed(assign, head)); err != nil {
		t.Fatalf("assign own room for fallback: %v", err)
	}
	for _, event := range lesson().Events {
		if event.GetLectureHallAssigned() || event.GetRoom().GetId() != "a214" {
			t.Fatalf("department room assignment missing: %v", event)
		}
	}
}
