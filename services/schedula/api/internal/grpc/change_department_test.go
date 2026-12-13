package grpc_test

import (
	"crypto/rand"
	"slices"
	"testing"

	"connectrpc.com/connect"
	mdm "fesmu/contract/mdm/enum"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestChangeReviewFollowsResourceDepartments(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	const otherDepartment = mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY
	token := rand.Text()
	client, _ := startScheduleServer(t, db, testDirectory{sharedTeaching: true, replacementDepartment: otherDepartment}, token)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	catalog := baseTestCatalog()
	catalog.Subjects[0].DepartmentId = plannerDepartment
	catalog.Rooms = append(catalog.Rooms, &pb.Room{
		Id: "other-room", Site: &pb.Site{Id: "main"}, Name: "Другая аудитория",
		Capacity: 30, OpensAt: 480, ClosesAt: 1140,
	})
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	for _, link := range []*rpc.DepartmentRoom{
		{DepartmentId: plannerDepartment, RoomId: "a214"},
		{DepartmentId: int32(otherDepartment), RoomId: "other-room"},
	} {
		if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{Room: link, Assigned: true}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
	}
	const day = "2026-12-07"
	const nextDay = "2026-12-08"
	const start = int32(540)
	draft, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_CLASS,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		DurationMinutes: 45, RoomId: "a214", Date: day, StartMinute: new(start),
	}}, as("scheduler")))
	if err != nil || len(draft.Msg.Events) != 1 {
		t.Fatalf("create lesson: %v, %v", draft, err)
	}
	lesson := draft.Msg.Events[0]
	published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: lesson.Id, Revision: lesson.Revision}, as("publisher")))
	if err != nil || len(published.Msg.Events) != 1 {
		t.Fatalf("publish lesson: %v, %v", published, err)
	}
	lesson = published.Msg.Events[0]
	reviewers := map[int32]string{plannerDepartment: "kafedra-reviewer", int32(otherDepartment): "other-kafedra"}
	both := []int32{plannerDepartment, int32(otherDepartment)}
	slices.Sort(both)
	for _, tc := range []struct {
		name        string
		author      string
		request     *rpc.ChangeCreateRequest
		departments []int32
	}{
		{"room replacement", "teacher", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_ROOM, RoomId: "other-room",
		}, []int32{int32(otherDepartment)}},
		{"room-only move by scheduling", "admin", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_MOVE, Date: day, StartMinute: new(start), RoomId: "other-room",
		}, []int32{int32(otherDepartment)}},
		{"instructor replacement", "teacher", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_INSTRUCTOR, InstructorId: "teacher-2",
		}, []int32{int32(otherDepartment)}},
		{"time and room move", "teacher", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_MOVE, Date: nextDay, StartMinute: new(start), RoomId: "other-room",
		}, both},
		{"new slot", "tester", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_SLOT, SlotDetails: &pb.EventInput{
				TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
				Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
				DurationMinutes: 90, RoomId: "other-room", Date: nextDay, StartMinute: new(start),
			},
		}, both},
		{"one department owns both resources", "tester", &rpc.ChangeCreateRequest{
			Type: enums.ChangeType_CHANGE_TYPE_SLOT, SlotDetails: &pb.EventInput{
				TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_EXAM,
				Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
				DurationMinutes: 90, RoomId: "a214", Date: nextDay, StartMinute: new(start),
			},
		}, []int32{plannerDepartment}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.request.Reason = "Причина для согласующих"
			if tc.request.Type != enums.ChangeType_CHANGE_TYPE_SLOT {
				tc.request.EventId, tc.request.Revision = lesson.Id, lesson.Revision
			}
			created, err := client.ChangeCreate(ctx, signed(tc.request, as(tc.author)))
			if err != nil || created.Msg.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_DEPARTMENT ||
				len(created.Msg.GetChange().GetReviewRoute()) != len(tc.departments)+2 {
				t.Fatalf("create change: %v, %v", created, err)
			}
			change := created.Msg.Change
			var previousReviewers []string
			for _, department := range tc.departments {
				reviewer := reviewers[department]
				decision := &rpc.ChangeDecideRequest{Id: change.Id, Approve: true, ReviewStep: change.ReviewStep}
				for _, actor := range []string{"kafedra-reviewer", "other-kafedra", "reviewer", "deanery-reviewer"} {
					queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{
						Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING),
					}, as(actor)))
					canSee := actor == reviewer || slices.Contains(previousReviewers, actor)
					if err != nil || canSee && (len(queue.Msg.Changes) != 1 || queue.Msg.Changes[0].Id != change.Id || queue.Msg.Changes[0].CanDecide != (actor == reviewer)) ||
						!canSee && len(queue.Msg.Changes) != 0 {
						t.Fatalf("queue for %s at step %d: %v, %v", actor, change.ReviewStep, queue, err)
					}
					if actor != reviewer {
						if _, err := client.ChangeDecide(ctx, signed(decision, as(actor))); connect.CodeOf(err) != connect.CodePermissionDenied {
							t.Fatalf("%s could decide at step %d: %v", actor, change.ReviewStep, err)
						}
					}
				}
				advanced, err := client.ChangeDecide(ctx, signed(decision, as(reviewer)))
				if err != nil || advanced.Msg.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_PENDING {
					t.Fatalf("forward by %s: %v, %v", reviewer, advanced, err)
				}
				change = advanced.Msg.Change
				previousReviewers = append(previousReviewers, reviewer)
			}
			rejected, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{
				Id: change.Id, ReviewStep: change.ReviewStep, Decision: "Перенос не согласован",
			}, as("deanery-reviewer")))
			if err != nil || rejected.Msg.GetChange().GetStatus() != enums.ChangeStatus_CHANGE_STATUS_REJECTED {
				t.Fatalf("reject by deanery: %v, %v", rejected, err)
			}
		})
	}
	for _, day := range []string{day, nextDay} {
		public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: day, DateTo: day, Group: "301"},
		}, as("")))
		if err != nil || day == nextDay && len(public.Msg.Events) != 0 ||
			day != nextDay && (len(public.Msg.Events) != 1 || public.Msg.Events[0].Id != lesson.Id || public.Msg.Events[0].Room != "Аудитория 214") {
			t.Fatalf("public calendar during review on %s: %v, %v", day, public, err)
		}
	}
	if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: lesson.Id}, as("other-kafedra"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("resource reviewer gained direct event access: %v", err)
	}

	if err := db.WithContext(ctx).Table("events").Where("id = ?", lesson.Id).Update("department_id", plannerDepartment).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := client.DepartmentRoomReplace(ctx, signed(&rpc.DepartmentRoomReplaceRequest{
		RoomId: "a214", DepartmentId: int32(otherDepartment), ExpectedDepartmentIds: []int32{plannerDepartment},
	}, as("scheduler"))); err != nil {
		t.Fatal(err)
	}
	requested, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: lesson.Id, Revision: lesson.Revision, Type: enums.ChangeType_CHANGE_TYPE_MOVE, Date: nextDay, StartMinute: new(start),
		RequestingDepartmentId: plannerDepartment, Reason: "Перенос по заявке кафедры",
	}, as("head")))
	if err != nil || len(requested.Msg.GetChange().GetReviewRoute()) != 2 {
		t.Fatalf("department move should include the new room owner: %v, %v", requested, err)
	}
	officeQueue := func() []*pb.Change {
		t.Helper()
		queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{RequestingDepartmentId: new(int32(0))}, as("reviewer")))
		if err != nil {
			t.Fatal(err)
		}
		return queue.Msg.Changes
	}
	decision := &rpc.ChangeDecideRequest{Id: requested.Msg.Change.Id, Approve: true, ReviewStep: 1}
	if len(officeQueue()) != 0 {
		t.Fatal("scheduling received the department request before the room owner")
	}
	queue, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{
		Status: new(enums.ChangeStatus_CHANGE_STATUS_PENDING),
	}, as("other-kafedra")))
	if err != nil || len(queue.Msg.Changes) != 1 || queue.Msg.Changes[0].Id != decision.Id || !queue.Msg.Changes[0].CanDecide {
		t.Fatalf("new room owner's queue: %v, %v", queue, err)
	}
	forwarded, err := client.ChangeDecide(ctx, signed(decision, as("other-kafedra")))
	if err != nil || forwarded.Msg.GetChange().GetStage() != enums.ChangeStage_CHANGE_STAGE_SCHEDULING ||
		!slices.ContainsFunc(officeQueue(), func(change *pb.Change) bool { return change.Id == decision.Id && change.CanDecide }) {
		t.Fatalf("forward the department request to scheduling: %v, %v", forwarded, err)
	}
	individual, err := client.ChangeQueueFetch(ctx, signed(&rpc.ChangeQueueFetchRequest{}, as("reviewer")))
	if err != nil || slices.ContainsFunc(individual.Msg.Changes, func(change *pb.Change) bool { return change.Id == decision.Id }) {
		t.Fatalf("department request duplicated in the individual queue: %v, %v", individual, err)
	}
}
