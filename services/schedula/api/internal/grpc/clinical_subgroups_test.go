package grpc_test

import (
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestParallelClinicalSubgroups(t *testing.T) {
	ctx := t.Context()
	client, as, item := plannerFixtureWithDirectory(t, testDirectory{sharedTeaching: true})
	const day = "2026-12-07"
	const clinical = enums.EventType_EVENT_TYPE_CLINICAL_CYCLE
	load := func(kind enums.EventType, subgroup string) *rpc.WorkloadRef {
		t.Helper()
		out, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: &rpc.WorkloadItem{
			TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: plannerDepartment, Type: kind,
			Audiences: []*pb.Audience{{Group: "301", Subgroup: subgroup, Course: 3}}, PlannedHours: 4, HoursPerClass: 4,
		}}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		return &rpc.WorkloadRef{Id: out.Msg.Item.Id, Revision: out.Msg.Item.Revision}
	}
	plan := func(row *rpc.WorkloadRef, start int32) error {
		_, err := client.CyclePlan(ctx, signed(&rpc.CyclePlanRequest{
			TermId: item.TermId, Workload: []*rpc.WorkloadRef{row},
			Schedule: &rpc.CycleSchedule{Date: day, StartMinute: start, HoursPerDay: 4},
		}, as("scheduler")))
		return err
	}
	busy := func(row *rpc.WorkloadRef) []*rpc.CycleBusyDay {
		t.Helper()
		out, err := client.CyclesFetch(ctx, signed(&rpc.CyclesFetchRequest{
			TermId: item.TermId, WorkloadIds: []string{row.Id},
		}, as("scheduler")))
		if err != nil {
			t.Fatal(err)
		}
		return out.Msg.BusyDays
	}
	subgroups := []struct {
		id, book, student, teacher, room string
		start                            int32
	}{
		{"1", "1024001", "student", "teacher", "clinic-1", 510},
		{"2", "1024002", "student-2", "teacher-2", "clinic-2", 540},
	}
	for i, group := range subgroups {
		site := &pb.Site{Id: group.room, Name: group.room, Address: "Адрес " + group.id, Clinical: true, MeetingPoint: "Вход " + group.id}
		room := &pb.Room{Id: group.room, Site: site, Name: "Кабинет " + group.id, Capacity: 1, ClosesAt: 1335}
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
			Sites: []*pb.Site{site}, Rooms: []*pb.Room{room},
		}}, as("admin"))); err != nil {
			t.Fatal(err)
		}
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
			RecordBook: group.book, Group: "301", Subgroup: group.id, DateFrom: day, DateTo: day,
		}}, as("admin"))); err != nil {
			t.Fatal(err)
		}
		if _, err := client.DepartmentRoomSave(ctx, signed(&rpc.DepartmentRoomSaveRequest{
			Room: &rpc.DepartmentRoom{DepartmentId: plannerDepartment, RoomId: group.room}, Assigned: true,
		}, as("scheduler"))); err != nil {
			t.Fatal(err)
		}
		row := load(clinical, group.id)
		if days := busy(row); len(days) != 0 {
			t.Fatalf("subgroup %s is free: %v", group.id, days)
		}
		if err := plan(row, group.start); err != nil {
			t.Fatal(err)
		}
		days := busy(row)
		if len(days) != 1 || days[0].Date != day || days[0].CycleId == "" {
			t.Fatalf("expected only the cycle of subgroup %s: %v", group.id, days)
		}
		assign := func(instructor, roomID string) error {
			_, err := client.CycleAssign(ctx, signed(&rpc.CycleAssignRequest{
				DepartmentId: plannerDepartment, Assignments: []*rpc.CycleAssignment{{
					Cycle:     &rpc.WorkloadRef{Id: days[0].CycleId, Revision: 1},
					Resources: &rpc.CycleResources{InstructorId: instructor, RoomIds: []string{roomID}},
				}},
			}, as("head")))
			return err
		}
		if i == 1 {
			if err := assign(group.teacher, subgroups[0].room); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("accepted a full room: %v", err)
			}
			if err := assign(subgroups[0].teacher, group.room); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("accepted overlapping instructor without confirmation: %v", err)
			}
		}
		if err := assign(group.teacher, group.room); err != nil {
			t.Fatal(err)
		}
	}
	for _, row := range []*rpc.WorkloadRef{load(clinical, "1"), load(enums.EventType_EVENT_TYPE_CYCLE, "")} {
		if len(busy(row)) == 0 {
			t.Fatal("occupied group shown as free")
		}
		if err := plan(row, 900); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted a conflicting cycle later that day: %v", err)
		}
	}
	for _, group := range subgroups {
		out, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
			Personal: true, Filter: &pb.ScheduleFilter{DateFrom: day, DateTo: day},
		}, as(group.student)))
		if err != nil || len(out.Msg.Events) != 1 {
			t.Fatalf("subgroup %s calendar: %v, %v", group.id, out, err)
		}
		event := out.Msg.Events[0]
		if event.Status != enums.EventStatus_EVENT_STATUS_PUBLISHED || event.Details.GetStartMinute() != group.start ||
			event.Room.GetSite().GetId() != group.room || event.Details.MeetingPoint != "Вход "+group.id || event.Details.InstructorId != group.teacher {
			t.Fatalf("wrong clinical day for subgroup %s: %v", group.id, event)
		}
		options, err := client.ChangeOptionsFetch(ctx, signed(&rpc.ChangeOptionsFetchRequest{
			EventId: event.Id, Date: "2026-12-08", Type: enums.ChangeType_CHANGE_TYPE_MOVE,
		}, as(group.teacher)))
		if err != nil || len(options.Msg.Slots) != 0 {
			t.Fatalf("offered a transfer after the subgroup expired: %v, %v", options, err)
		}
	}
}
