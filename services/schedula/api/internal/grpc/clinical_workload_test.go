package grpc_test

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestClinicalWorkloadRequiresEverySubgroup(t *testing.T) {
	ctx := t.Context()
	f := newWorkloadFixture(t)
	item := &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: enums.EventType_EVENT_TYPE_CLINICAL_CYCLE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, PlannedHours: 8, HoursPerClass: 4,
	}
	reject := func(item *rpc.WorkloadItem) {
		t.Helper()
		if _, err := f.saveWorkload(ctx, item); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "подгруппу") {
			t.Fatalf("clinical cycle without a subgroup: %v", err)
		}
	}
	reject(item)
	item.Audiences[0].Subgroup = "1"
	item.Audiences = append(item.Audiences, &pb.Audience{Group: "302", Course: 3, Subgroup: " "})
	reject(item)
	item.Audiences[1].Subgroup = "2"
	saved, err := f.saveWorkload(ctx, item)
	if err != nil {
		t.Fatal(err)
	}
	saved.Msg.Item.Audiences[0].Subgroup = ""
	reject(saved.Msg.Item)
	rows, err := f.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: "term"}, f.as("scheduler")))
	if err != nil || len(rows.Msg.Items) != 1 || rows.Msg.Items[0].Revision != 1 || rows.Msg.Items[0].Audiences[0].Subgroup != "1" {
		t.Fatalf("invalid clinical workload changed the registry: %v, %v", rows, err)
	}
}
