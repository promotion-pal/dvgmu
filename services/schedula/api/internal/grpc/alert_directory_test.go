package grpc_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/grpc"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	en "fesmu/contract/schedula/enum"
)

type alertQuery func(*mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse

func (query alertQuery) UserDirectoryFetch(_ context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if page := query(req.Msg); page != nil {
		return connect.NewResponse(page), nil
	}
	return nil, connect.NewError(connect.CodeUnavailable, errors.New("directory offline"))
}

func TestAlertDirectoryRoster(t *testing.T) {
	const student = mdmenum.UserRole_USER_ROLE_STUDENT
	directory := grpc.AlertDirectory(nil, alertQuery(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		if q.ProfileKind != "student" || q.Role != student || q.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE ||
			!q.ActiveStudentsOnly || q.StudentGroup != "301" || q.Course != 3 {
			t.Fatalf("unexpected roster query: %v", q)
		}
		entry := func(id, group string, course int32) *mdm.UserDirectoryEntry {
			return &mdm.UserDirectoryEntry{Uuid: id, Roles: []mdmenum.UserRole{student}, Students: []*mdm.UserDirectoryStudent{{Group: group, Course: course}}}
		}
		if q.Offset == 0 {
			return &mdm.UserDirectoryFetchResponse{ProfileKind: "student", NextOffset: 3, Users: []*mdm.UserDirectoryEntry{
				entry("one", " 301 ", 3), entry("another-course", "301", 2), entry("another-group", "302", 3),
			}}
		}
		if q.Offset != 3 {
			t.Fatalf("unexpected offset: %d", q.Offset)
		}
		return &mdm.UserDirectoryFetchResponse{ProfileKind: "student", Users: []*mdm.UserDirectoryEntry{entry("two", "301", 3)}}
	}))
	if ids, err := directory.Roster(t.Context(), "301", 3); err != nil || !slices.Equal(ids, []string{"one", "two"}) {
		t.Fatalf("active roster: %v, %v", ids, err)
	}
}

func TestAlertDirectoryInstructors(t *testing.T) {
	const teacher = mdmenum.UserRole_USER_ROLE_TEACHER
	var batches []int
	directory := grpc.AlertDirectory(nil, alertQuery(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		if q.ProfileKind != "" || q.Role != teacher || q.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE ||
			len(q.UserUuids) == 0 || len(q.UserUuids) > 200 || slices.Contains(q.UserUuids, "") {
			t.Fatalf("unexpected instructor query: %v", q)
		}
		batches = append(batches, len(q.UserUuids))
		result := &mdm.UserDirectoryFetchResponse{Users: []*mdm.UserDirectoryEntry{{Uuid: "unrelated", Roles: []mdmenum.UserRole{teacher}}}}
		for _, id := range q.UserUuids {
			if id != "inactive" {
				result.Users = append(result.Users, &mdm.UserDirectoryEntry{Uuid: id, Roles: []mdmenum.UserRole{teacher}})
			}
		}
		return result
	}))
	if ids, err := directory.Instructors(t.Context(), nil); err != nil || len(ids) != 0 {
		t.Fatalf("empty instructor list: %v, %v", ids, err)
	}
	var teachers []string
	for i := range 201 {
		teachers = append(teachers, fmt.Sprintf("teacher-%03d", i))
	}
	ids, err := directory.Instructors(t.Context(), append(slices.Clone(teachers), teachers[0], "", "inactive"))
	if err != nil || !slices.Equal(ids, teachers) || !slices.Equal(batches, []int{200, 2}) {
		t.Fatalf("instructors: %v, batches %v, %v", ids, batches, err)
	}
}

func TestAlertDirectoryReviewers(t *testing.T) {
	const office = mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_OTDEL_PLANIROVANIYA_I_KONTROLYA_KACHESTVA_OBRAZOVANIYA
	const dean = mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA
	chair := models.ChangeReviewStep{Stage: en.ChangeStage_CHANGE_STAGE_DEPARTMENT, Scopes: []int32{plannerDepartment}}
	for _, tc := range []struct {
		step       models.ChangeReviewStep
		department mdmenum.UserEmployeeDepartment
		user       string
	}{
		{chair, mdmenum.UserEmployeeDepartment(plannerDepartment), "kafedra-reviewer"},
		{models.ChangeReviewStep{Stage: en.ChangeStage_CHANGE_STAGE_DEANERY, Scopes: []int32{10}}, dean, "deanery-reviewer"},
		{models.ChangeReviewStep{Stage: en.ChangeStage_CHANGE_STAGE_DEANERY}, office, "reviewer"},
		{models.ChangeReviewStep{Stage: en.ChangeStage_CHANGE_STAGE_SCHEDULING}, office, "reviewer"},
		{models.ChangeReviewStep{}, office, "reviewer"},
	} {
		var revoked atomic.Bool
		directory := grpc.AlertDirectory(testDirectory{transferReviewRevoked: &revoked}, alertQuery(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
			if q.ProfileKind != "employee" || q.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE || q.EmployeeDepartment != tc.department {
				t.Fatalf("unexpected reviewer query: %v", q)
			}
			employees := []*mdm.UserDirectoryEmployee{{Department: tc.department}}
			return &mdm.UserDirectoryFetchResponse{ProfileKind: "employee", Users: []*mdm.UserDirectoryEntry{
				{Uuid: tc.user, Employees: employees}, {Uuid: tc.user, Employees: employees},
				{Uuid: "staff", Employees: employees}, {Uuid: "teacher", Employees: employees},
			}}
		}))
		actors, err := directory.Reviewers(t.Context(), tc.step)
		if err != nil || len(actors) != 1 || actors[0].ID != tc.user {
			t.Fatalf("reviewers for %+v: %v, %v", tc.step, actors, err)
		}
		if tc.user == "kafedra-reviewer" {
			revoked.Store(true)
			if actors, err := directory.Reviewers(t.Context(), tc.step); err != nil || len(actors) != 0 {
				t.Fatalf("revoked reviewer: %v, %v", actors, err)
			}
		}
	}
}

func TestAlertDirectoryAuthorAndRetry(t *testing.T) {
	var revoked atomic.Bool
	directory := grpc.AlertDirectory(testDirectory{testingRevoked: &revoked}, alertQuery(func(*mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		return nil
	}))
	if actor, err := directory.Author(t.Context(), "tester"); err != nil || !actor.CanOpenChangeQueue() {
		t.Fatalf("slot author: %v, %v", actor, err)
	}
	revoked.Store(true)
	if actor, err := directory.Author(t.Context(), "tester"); err != nil || actor.ID != "" {
		t.Fatalf("revoked author: %v, %v", actor, err)
	}
	if _, err := directory.Reviewers(t.Context(), models.ChangeReviewStep{}); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("directory outage should trigger retry: %v", err)
	}
}
