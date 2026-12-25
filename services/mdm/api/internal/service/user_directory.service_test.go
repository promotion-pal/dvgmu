package service

import (
	"context"
	"errors"
	enum "fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"
	"testing"
)

type directoryTestStore struct{ query *pb.UserDirectoryFetchRequest }

func (f *directoryTestStore) UserDirectoryFetch(_ context.Context, q *pb.UserDirectoryFetchRequest) (*pb.UserDirectoryFetchResponse, error) {
	f.query = q
	return &pb.UserDirectoryFetchResponse{}, nil
}
func TestDirectoryFiltersValidateRoleFeaturesBeforeFetching(t *testing.T) {
	invalid := []*pb.UserDirectoryFetchRequest{
		{Role: 999}, {Course: 7}, {Limit: 201}, {Offset: -1}, {RecordBook: "invalid"}, {Role: enum.UserRole_USER_ROLE_STAFF, Course: 2},
		{Role: enum.UserRole_USER_ROLE_STUDENT, EmployeeDepartment: 1}, {Course: 2, EmployeePosition: "Врач"}, {UserUuids: []string{"bad"}}, {ProfileKind: "bad"}, {ProfileKind: "employee", Course: 2},
		{UserIds: []int64{1}}, {ProfileKind: "student", UserIds: []int64{1}},
		{ProfileKind: "employee", UserIds: []int64{0}}, {ProfileKind: "employee", UserIds: []int64{1, -1}},
	}
	for _, q := range invalid {
		store := &directoryTestStore{}
		_, err := NewUserDirectoryService(store).Fetch(context.Background(), q)
		if !errors.Is(err, ErrDirectoryQuery) || store.query != nil {
			t.Fatalf("invalid query reached storage: %v / %v", q, err)
		}
	}
}
func TestDirectoryEmployeeIDBatch(t *testing.T) {
	store := &directoryTestStore{}
	s := NewUserDirectoryService(store)
	q := &pb.UserDirectoryFetchRequest{ProfileKind: "employee", UserIds: make([]int64, 200)}
	for i := range q.UserIds {
		q.UserIds[i] = 9007199254740993 + int64(i)
	}
	if _, err := s.Fetch(context.Background(), q); err != nil {
		t.Fatal(err)
	}
	if store.query.Limit != 50 || store.query.Role != 0 || store.query.UserIds[0] != q.UserIds[0] {
		t.Fatalf("unexpected employee query: %v", store.query)
	}
	q.UserIds = append(q.UserIds, 1)
	if _, err := s.Fetch(context.Background(), q); !errors.Is(err, ErrDirectoryQuery) {
		t.Fatalf("oversized employee batch: %v", err)
	}
}
func TestDirectoryStudentFiltersAreServerSideAndDoNotMutateCaller(t *testing.T) {
	store := &directoryTestStore{}
	query := &pb.UserDirectoryFetchRequest{Course: 2, StudentGroup: " 201 ", Query: " Иванов  Иван "}
	if _, err := NewUserDirectoryService(store).Fetch(context.Background(), query); err != nil {
		t.Fatal(err)
	}
	if (store.query.Role != 0 || store.query.ProfileKind != "student") || store.query.StudentGroup != "201" || store.query.Limit != 50 || store.query.Query != "Иванов Иван" {
		t.Fatalf("normalization failed: %v", store.query)
	}
	if query.Role != 0 || query.StudentGroup != " 201 " {
		t.Fatal("caller query mutated")
	}
}
