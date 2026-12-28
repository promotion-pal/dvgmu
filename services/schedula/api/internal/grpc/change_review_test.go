package grpc_test

import (
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestRoomOnlyMovePreservesExistingGap(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixture(t)
	const day = "2026-12-07"
	const kind = scheduleenum.ChangeType_CHANGE_TYPE_MOVE
	publish := func(start int32) *pb.Event {
		t.Helper()
		saved, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: item.TermId, SubjectId: item.SubjectId, Audiences: item.Audiences,
			Type: scheduleenum.EventType_EVENT_TYPE_CLASS, InstructorId: "teacher", RoomId: "a",
			Date: day, StartMinute: &start, DurationMinutes: 45,
		}}, as("scheduler")))
		if err != nil || len(saved.Msg.Events) != 1 {
			t.Fatalf("save nearby lesson: %v, %v", saved, err)
		}
		event := saved.Msg.Events[0]
		published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
			Id: event.Id, Revision: event.Revision,
		}, as("publisher")))
		if err != nil || len(published.Msg.Events) != 1 {
			t.Fatalf("publish nearby lesson: %v, %v", published, err)
		}
		return published.Msg.Events[0]
	}
	first, second := publish(540), publish(590)
	blocked, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{
		EventId: first.Id, Revision: first.Revision, Date: day, StartMinute: new(int32(545)), RoomId: "b", Reason: "Изменение времени",
	}, as("publisher")))
	if err != nil || blocked.Msg.Event != nil || !slices.ContainsFunc(blocked.Msg.Issues, func(issue *pb.Issue) bool {
		return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_GROUP
	}) {
		t.Fatalf("changed time must satisfy the group gap: %v, %v", blocked, err)
	}
	checkOptions := func(event *pb.Event, actor string, direct bool) {
		t.Helper()
		options, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
			Date: day, EventId: event.Id, Type: kind, DirectMove: direct,
		}, as(actor)))
		if err != nil || !slices.ContainsFunc(options.Msg.Slots, func(slot *rpc.ChangeSlot) bool {
			return slot.StartMinute == event.Details.GetStartMinute() && slices.Contains(slot.RoomIds, "b")
		}) {
			t.Fatalf("available room at unchanged time missing: %v, %v", options, err)
		}
	}
	checkOptions(first, "teacher", false)
	request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: first.Id, Revision: first.Revision, Type: kind, Date: day,
		StartMinute: first.Details.StartMinute, RoomId: "b", Reason: "Замена аудитории",
	}, as("teacher")))
	if err != nil || request.Msg.Change == nil {
		t.Fatalf("create room-only move: %v, %v", request, err)
	}
	change := request.Msg.Change
	for _, reviewer := range []string{"kafedra-reviewer", "deanery-reviewer", "reviewer"} {
		decision, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
			Id: change.Id, Approve: true, ReviewStep: change.ReviewStep,
		}, as(reviewer)))
		if err != nil || decision.Msg.Change == nil {
			t.Fatalf("approve room-only move as %s: %v, %v", reviewer, decision, err)
		}
		change = decision.Msg.Change
	}
	if change.Status != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED || change.After.Details.RoomId != "b" {
		t.Fatalf("room-only move did not apply: %v", change)
	}
	checkOptions(second, "publisher", true)
	direct, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{
		EventId: second.Id, Revision: second.Revision, Date: day, StartMinute: second.Details.StartMinute,
		RoomId: "b", Reason: "Замена аудитории",
	}, as("publisher")))
	if err != nil || direct.Msg.GetEvent().GetDetails().GetRoomId() != "b" {
		t.Fatalf("apply room-only direct move: %v, %v", direct, err)
	}
	const room = scheduleenum.ChangeType_CHANGE_TYPE_ROOM
	if direct.Msg.Event.Change != room || change.Type != room || change.After.Change != room {
		t.Fatalf("room-only changes reported as moves: direct=%v, requested=%v, published=%v", direct.Msg.Event.Change, change.Type, change.After.Change)
	}
	for _, actor := range []string{"student", "teacher"} {
		schedule, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
			Personal: true, Filter: &pb.ScheduleFilter{DateFrom: day, DateTo: day},
		}, as(actor)))
		if err != nil || len(schedule.Msg.Events) != 2 {
			t.Fatalf("personal schedule for %s: %v, %v", actor, schedule, err)
		}
		for _, event := range schedule.Msg.Events {
			if event.Change != room || event.PreviousRoomLabel != "Корпус · Ауд. 101" || event.Room.GetId() != "b" {
				t.Fatalf("room change missing for %s: %v", actor, event)
			}
		}
	}
	history := &rpc.ChangeHistoryFetchRequest{EventId: second.Id}
	if _, err := client.ChangeHistoryFetch(ctx, signed(history, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student history access: %v", err)
	}
	if result, err := client.ChangeHistoryFetch(ctx, signed(history, as("teacher"))); err != nil || len(result.Msg.Changes) != 0 {
		t.Fatalf("private publisher history exposed to teacher: %v, %v", result, err)
	}
}

func TestTeacherTransferReviewRoute(t *testing.T) {
	ctx := t.Context()
	db := storage.New(testDatabase(t))
	var reviewRevoked atomic.Bool
	users, directory := startTestDirectory(t, testDirectory{sharedTeaching: true, transferReviewRevoked: &reviewRevoked})
	svc := service.New(db, time.UTC, grpc.Students(directory), "term")
	token := rand.Text()
	client, _ := startTestRPC(t, svc, token, users, directory)
	as := headersFor(token)

	const day = "2026-11-24"
	const targetDay = "2026-11-25"
	const initialMinute = 540
	const targetMinute = 660
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: "2026-09-01", DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Практикум"}},
		Sites:    []*pb.Site{{Id: "site", Name: "Корпус", Address: "Адрес"}},
		Rooms: []*pb.Room{
			{Id: "r1", Name: "101", Site: &pb.Site{Id: "site"}, Capacity: 40, OpensAt: 480, ClosesAt: 1080},
			{Id: "r2", Name: "102", Site: &pb.Site{Id: "site"}, Capacity: 40, OpensAt: 480, ClosesAt: 1080},
		},
	}); err != nil {
		t.Fatal(err)
	}
	save := func(user, group string, course int32, date string, minute int32, room string) *pb.Event {
		t.Helper()
		drafts, err := svc.Save(ctx, &rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LAB,
			Audiences: []*pb.Audience{{Group: group, Course: course}}, InstructorId: user,
			Date: date, StartMinute: &minute, DurationMinutes: 45, RoomId: room,
		}}, service.Actor{ID: "admin", CanEdit: true})
		if err != nil || len(drafts) != 1 {
			t.Fatalf("setup draft: %v, %v", drafts, err)
		}
		return drafts[0]
	}
	publish := func(draft *pb.Event) *pb.Event {
		t.Helper()
		result, err := svc.Publish(ctx, &rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision})
		if err != nil || len(result.GetEvents()) != 1 {
			t.Fatalf("setup published event: %v, %v", result, err)
		}
		return result.Events[0]
	}
	event := publish(save("teacher", "301", 3, day, initialMinute, "r1"))
	foreign := publish(save("teacher-2", "402", 4, day, initialMinute, "r2"))
	options, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{Date: day}, as("teacher")))
	if err != nil || len(options.Msg.Events) != 1 || options.Msg.Events[0].Id != event.Id || len(options.Msg.Rooms) != 2 {
		t.Fatalf("teacher form options: %v, %v", options, err)
	}
	if _, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{Date: day}, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student form access: %v", err)
	}
	changeOptions := func(date string, kind scheduleenum.ChangeType) *rpc.ChangeOptionsFetchResponse {
		t.Helper()
		result, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{Date: date, EventId: event.Id, Type: kind}, as("teacher")))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg
	}
	const (
		moveKind       = scheduleenum.ChangeType_CHANGE_TYPE_MOVE
		roomKind       = scheduleenum.ChangeType_CHANGE_TYPE_ROOM
		instructorKind = scheduleenum.ChangeType_CHANGE_TYPE_INSTRUCTOR
	)
	if options := changeOptions(day, roomKind); len(options.Rooms) != 0 {
		t.Fatalf("busy room visible at original time: %v", options)
	}
	if options := changeOptions(day, instructorKind); len(options.Instructors) != 0 {
		t.Fatalf("busy instructor visible at original time: %v", options)
	}
	if _, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
		Date: day, EventId: foreign.Id, Type: moveKind,
	}, as("teacher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("teacher queried options for another instructor's event: %v", err)
	}
	if _, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student queue access: %v", err)
	}
	if result, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: day}}, as("kafedra-reviewer"))); err != nil ||
		!result.Msg.CanOpenChangeQueue || len(result.Msg.Events) > 0 {
		t.Fatalf("scoped reviewer accessed full calendar: %v, %v", result, err)
	}
	move := &rpc.ChangeCreateRequest{
		EventId: foreign.Id, Revision: foreign.Revision, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE,
		Date: targetDay, StartMinute: new(int32(targetMinute)), RoomId: "r2", Reason: "Изменение графика",
	}
	if _, err := client.ChangeCreate(ctx, signed(move, as("teacher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("teacher requested change for another instructor: %v", err)
	}
	move.EventId, move.Revision = event.Id, event.Revision
	expectOriginal := func() {
		t.Helper()
		row, err := db.Event(ctx, event.Id)
		if err != nil || row.Revision != event.Revision || *row.StartMinute != initialMinute || row.Room.ID != "r1" {
			t.Fatalf("publication changed before final approval: %v, %v", row, err)
		}
	}
	var changeID string
	queue := func(user string, status *scheduleenum.ChangeStatus, wantCount int, canDecide bool) *pb.Change {
		t.Helper()
		result, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{Status: status}, as(user)))
		if err != nil || len(result.Msg.Changes) != wantCount {
			t.Fatalf("queue for %s: %v, %v", user, result, err)
		}
		if wantCount == 0 {
			return nil
		}
		record := result.Msg.Changes[0]
		if record.Id != changeID || record.CanDecide != canDecide {
			t.Fatalf("queue access for %s: %v", user, record)
		}
		return record
	}
	submit := func() *pb.Change {
		t.Helper()
		result, err := client.ChangeCreate(ctx, signed(move, as("teacher")))
		if err != nil || result.Msg.GetChange().GetStage() != scheduleenum.ChangeStage_CHANGE_STAGE_DEPARTMENT ||
			result.Msg.Change.GetReviewStep() != 1 || result.Msg.Change.CanDecide {
			t.Fatalf("submit transfer: %v, %v", result, err)
		}
		changeID = result.Msg.Change.Id
		return result.Msg.Change
	}
	decide := func(user string, approve bool, step int32, comment string) (*rpc.ChangeDecideResponse, error) {
		result, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: changeID, Approve: approve, ReviewStep: step, Decision: comment}, as(user)))
		if result == nil {
			return nil, err
		}
		return result.Msg, err
	}
	cancel := func(blocker *pb.Event) {
		t.Helper()
		_, err := svc.CancelEvent(ctx, &rpc.EventCancelRequest{EventId: blocker.Id, Revision: blocker.Revision, Reason: "Освободить аудиторию"}, service.Actor{ID: "admin", CanPublish: true})
		if err != nil {
			t.Fatal(err)
		}
	}

	blocker := publish(save("teacher-2", "402", 4, targetDay, targetMinute, "r2"))
	hasSlot := func(options *rpc.ChangeOptionsFetchResponse, room string) bool {
		return slices.ContainsFunc(options.Slots, func(slot *rpc.ChangeSlot) bool {
			return slot.StartMinute == targetMinute && slices.Contains(slot.RoomIds, room)
		})
	}
	if options := changeOptions(targetDay, moveKind); hasSlot(options, "r2") || !hasSlot(options, "r1") {
		t.Fatalf("move slot includes occupied room or omits free room: %v", options)
	}
	if options := changeOptions("2026-11-26", moveKind); !hasSlot(options, "r2") {
		t.Fatalf("room missing from slots on another date: %v", options)
	}
	if blocked, err := client.ChangeCreate(ctx, signed(move, as("teacher"))); err != nil || blocked.Msg.Change != nil || len(blocked.Msg.Issues) == 0 {
		t.Fatalf("conflict at submission: %v, %v", blocked, err)
	}
	queue("teacher", nil, 0, false)
	cancel(blocker)
	draftBlocker := save("teacher-2", "402", 4, targetDay, targetMinute, "r2")
	if options := changeOptions(targetDay, moveKind); hasSlot(options, "r2") {
		t.Fatalf("slot occupied by a draft is visible: %v", options)
	}

	created := submit()
	if created.Before.Room.Id != "r1" || created.After.Room.Id != "r2" || created.After.Details.Date != targetDay ||
		created.After.Details.GetStartMinute() != targetMinute {
		t.Fatalf("original and proposed values: %v", created)
	}
	if _, err := client.ChangeCreate(ctx, signed(move, as("teacher"))); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("duplicate pending transfer: %v", err)
	}
	queue("teacher", nil, 1, false)
	queue("kafedra-reviewer", nil, 1, true)
	reviewRevoked.Store(true)
	if _, err := decide("kafedra-reviewer", true, 1, ""); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("revoked department reviewer: %v", err)
	}
	reviewRevoked.Store(false)
	for _, user := range []string{"teacher-2", "other-kafedra", "other-deanery", "deanery-reviewer", "reviewer"} {
		queue(user, new(scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING), 0, false)
		if _, err := decide(user, true, 1, ""); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s acted before their stage: %v", user, err)
		}
	}
	if result, err := decide("kafedra-reviewer", true, 1, "Проверено кафедрой"); err != nil ||
		result.GetChange().GetStage() != scheduleenum.ChangeStage_CHANGE_STAGE_DEANERY || len(result.Change.Reviews) != 1 {
		t.Fatalf("forward by department: %v, %v", result, err)
	}
	expectOriginal()
	queue("kafedra-reviewer", nil, 1, false)
	queue("other-deanery", nil, 0, false)
	queue("deanery-reviewer", nil, 1, true)
	if result, err := decide("deanery-reviewer", true, 2, ""); err != nil ||
		result.GetChange().GetStage() != scheduleenum.ChangeStage_CHANGE_STAGE_SCHEDULING || len(result.Change.Reviews) != 2 {
		t.Fatalf("forward by deanery: %v, %v", result, err)
	}
	if _, err := decide("reviewer", true, 2, ""); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale decision reached next stage: %v", err)
	}
	expectOriginal()
	if blocked, err := decide("reviewer", true, 3, ""); err != nil || blocked.Change != nil || !slices.ContainsFunc(blocked.Issues, func(issue *pb.Issue) bool {
		return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_ROOM && issue.ConflictingEvent == nil
	}) {
		t.Fatalf("draft conflict at final approval without draft details: %v, %v", blocked, err)
	}
	blocker = publish(draftBlocker)
	if blocked, err := decide("reviewer", true, 3, ""); err != nil || blocked.Change != nil || len(blocked.Issues) == 0 {
		t.Fatalf("conflict at final approval: %v, %v", blocked, err)
	}
	expectOriginal()
	queue("reviewer", new(scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING), 1, true)
	cancel(blocker)
	if result, err := decide("reviewer", true, 3, ""); err != nil || result.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED ||
		len(result.Change.Reviews) != 3 || result.Change.After.Id != event.Id || result.Change.After.Revision != event.Revision+1 {
		t.Fatalf("final approval: %v, %v", result, err)
	}
	if _, err := decide("reviewer", true, 3, ""); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("replayed final approval: %v", err)
	}
	if options := changeOptions(targetDay, roomKind); len(options.Rooms) != 1 || options.Rooms[0].Id != "r1" {
		t.Fatalf("free replacement room is missing: %v", options)
	}
	if options := changeOptions(targetDay, instructorKind); len(options.Instructors) != 1 || options.Instructors[0].Id != "teacher-2" {
		t.Fatalf("free replacement instructor is missing: %v", options)
	}
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: targetDay, Group: "301"}}, map[string]string{"Authorization": "Bearer " + token}))
	if err != nil || len(public.Msg.Events) != 1 || public.Msg.Events[0].Id != event.Id || public.Msg.Events[0].StartMinute != targetMinute ||
		public.Msg.Events[0].Room != "102" {
		t.Fatalf("public timetable after final approval: %v, %v", public, err)
	}
	for _, reader := range []string{"teacher", "student-2"} {
		result, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{DateFrom: targetDay}}, as(reader)))
		if err != nil || len(result.Msg.Events) != 1 || result.Msg.Events[0].Id != event.Id ||
			result.Msg.Events[0].Details.GetStartMinute() != targetMinute || result.Msg.Events[0].Room.Id != "r2" {
			t.Fatalf("personal timetable for %s after final approval: %v, %v", reader, result, err)
		}
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: event.Id}, as("teacher")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Reviews[0].Comment != "Проверено кафедрой" ||
		history.Msg.Changes[0].Reviews[2].ReviewerId != "reviewer" {
		t.Fatalf("author's audit: %v, %v", history, err)
	}

	move.Revision, move.Type, move.RoomId = event.Revision+1, scheduleenum.ChangeType_CHANGE_TYPE_ROOM, "r1"
	submit()
	if _, err := decide("kafedra-reviewer", false, 1, "  "); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("department rejection without comment: %v", err)
	}
	if result, err := decide("kafedra-reviewer", false, 1, "Аудитория нужна кафедре"); err != nil ||
		result.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED || len(result.Change.Reviews) != 1 {
		t.Fatalf("department rejection with comment: %v, %v", result, err)
	}
	queue("teacher", new(scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED), 1, false)
	submit()
	if _, err := decide("kafedra-reviewer", true, 1, ""); err != nil {
		t.Fatal(err)
	}
	const rejection = "В это время кафедра использует аудиторию"
	if result, err := decide("deanery-reviewer", false, 2, rejection); err != nil ||
		result.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED {
		t.Fatalf("deanery rejection with comment: %v, %v", result, err)
	}
	rejected := queue("teacher", new(scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED), 2, false)
	if rejected.GetDecision() != rejection || rejected.Reviews[1].Comment != rejection {
		t.Fatalf("rejection comment is missing from teacher queue: %v", rejected)
	}
	if row, err := db.Event(ctx, event.Id); err != nil || row.Revision != event.Revision+1 || row.Room.ID != "r2" {
		t.Fatalf("rejected room change modified the publication: %v, %v", row, err)
	}
	submit()
	for index, user := range []string{"kafedra-reviewer", "deanery-reviewer", "reviewer"} {
		if _, err := decide(user, true, int32(index+1), ""); err != nil {
			t.Fatal(err)
		}
	}
	if row, err := db.Event(ctx, event.Id); err != nil || row.Revision != event.Revision+2 || row.Room.ID != "r1" ||
		row.Date.Format(time.DateOnly) != targetDay || *row.StartMinute != targetMinute {
		t.Fatalf("room-only approval changed publication time: %v, %v", row, err)
	}
	move.Revision, move.RoomId = event.Revision+2, "r2"
	submit()
	var directoryCalls atomic.Int32
	facilities := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		directoryCalls.Add(1)
		http.Error(w, "directory offline", http.StatusServiceUnavailable)
	}))
	t.Cleanup(facilities.Close)
	db.ConnectRooms(facilities.Client(), facilities.URL, "test")
	if result, err := decide("kafedra-reviewer", false, 1, rejection); err != nil || result.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED || directoryCalls.Load() != 0 {
		t.Fatalf("rejection should not depend on Facilities: %v, %v, calls=%d", result, err, directoryCalls.Load())
	}
}
