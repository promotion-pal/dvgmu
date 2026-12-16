package grpc

import (
	"context"
	"log/slog"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/service"
	pb "fesmu/contract/mdm/service"
)

type studentQueryStore struct {
	service.StudentRepo
	userID int64
	book   string
}

func (s *studentQueryStore) StudentFetch(_ context.Context, userID int64, book string) ([]*models.Student, error) {
	s.userID, s.book = userID, book
	return nil, nil
}

func TestStudentFetchFilters(t *testing.T) {
	store := &studentQueryStore{}
	handler := UserNewController(service.NewUserService(slog.Default(), nil, nil, nil, nil, nil, store, nil), nil, nil, "")
	_, err := handler.StudentFetch(t.Context(), connect.NewRequest(&pb.StudentFetchRequest{UserId: 42, RecordBook: " 1126001 "}))
	if err != nil || store.userID != 42 || store.book != "1126001" {
		t.Fatalf("filtered query: %v, %v", store, err)
	}
	for _, req := range []*pb.StudentFetchRequest{{UserId: -1}, {RecordBook: " "}, {RecordBook: "11a6001"}} {
		if _, err := handler.StudentFetch(t.Context(), connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("invalid query %v: %v", req, err)
		}
	}
	_, err = handler.StudentFetch(t.Context(), connect.NewRequest(&pb.StudentFetchRequest{}))
	if err != nil || store.userID != 0 || store.book != "" {
		t.Fatalf("unfiltered query: %v, %v", store, err)
	}
}
