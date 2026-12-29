package grpc

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	pb "fesmu/contract/mdm/service"
)

type payrollReader interface {
	ResolveAssignments(context.Context, []string) ([]*pb.PayrollAssignment, error)
}

type PayrollDirectory struct {
	reader payrollReader
	token  string
}

func NewPayrollDirectory(reader payrollReader, token string) *PayrollDirectory {
	return &PayrollDirectory{reader: reader, token: token}
}

func (h *PayrollDirectory) ResolveAssignments(ctx context.Context, in *connect.Request[pb.ResolveAssignmentsRequest]) (*connect.Response[pb.ResolveAssignmentsResponse], error) {
	if !authorizedInternal(in.Header().Get("Authorization"), h.token) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("access denied"))
	}
	numbers := in.Msg.EmployeeNumbers
	if len(numbers) == 0 || len(numbers) > 10000 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid batch size"))
	}
	for _, n := range numbers {
		if n == "" || strings.TrimSpace(n) != n || utf8.RuneCountInString(n) > 80 {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid personnel number"))
		}
	}
	assignments, err := h.reader.ResolveAssignments(ctx, numbers)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("directory unavailable"))
	}
	response := connect.NewResponse(&pb.ResolveAssignmentsResponse{Assignments: assignments})
	response.Header().Set("Cache-Control", "private, no-store")
	return response, nil
}
