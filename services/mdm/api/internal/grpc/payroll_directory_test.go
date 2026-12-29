package grpc

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/mdm/service"
)

type testAssignments struct{ called bool }

func (r *testAssignments) ResolveAssignments(_ context.Context, numbers []string) ([]*pb.PayrollAssignment, error) {
	r.called = true
	return []*pb.PayrollAssignment{{EmployeeNumber: numbers[0]}}, nil
}

func TestPayrollDirectory(t *testing.T) {
	r := new(testAssignments)
	req := connect.NewRequest(&pb.ResolveAssignmentsRequest{EmployeeNumbers: []string{"00001"}})
	for _, tok := range []string{"", "wrong"} {
		req.Header().Set("Authorization", "Bearer "+tok)
		_, err := NewPayrollDirectory(r, "test").ResolveAssignments(context.Background(), req)
		if connect.CodeOf(err) != connect.CodePermissionDenied || r.called {
			t.Fatal("unprotected directory")
		}
	}
	req.Header().Set("Authorization", "Bearer test")
	svc := NewPayrollDirectory(r, "test")
	res, err := svc.ResolveAssignments(context.Background(), req)
	if err != nil || !r.called || res.Msg.Assignments[0].EmployeeNumber != "00001" {
		t.Fatal("lost number", err)
	}
	req.Msg.EmployeeNumbers = nil
	if _, err = svc.ResolveAssignments(context.Background(), req); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("empty list exposed directory")
	}
}
