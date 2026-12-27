package grpc

import (
	"context"
	"maps"
	"slices"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/service"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	en "fesmu/contract/schedula/enum"
	schedulaconnect "fesmu/contract/schedula/service/serviceconnect"
)

const alertPageSize = 200

type alertDirectory struct {
	users     mdmconnect.UserServiceClient
	directory mdmconnect.UserDirectoryServiceClient
}

func AlertDirectory(users mdmconnect.UserServiceClient, directory mdmconnect.UserDirectoryServiceClient) service.AlertDirectory {
	return alertDirectory{users: users, directory: directory}
}

func (d alertDirectory) active(ctx context.Context, q *mdm.UserDirectoryFetchRequest) ([]*mdm.UserDirectoryEntry, error) {
	q.UserStatus, q.Limit = mdmenum.UserStatus_USER_STATUS_ACTIVE, alertPageSize
	var entries []*mdm.UserDirectoryEntry
	for {
		resp, err := d.directory.UserDirectoryFetch(ctx, connect.NewRequest(q))
		if err != nil || resp.Msg.GetProfileKind() != q.ProfileKind {
			return nil, directoryUnavailable()
		}
		for _, user := range resp.Msg.Users {
			if user.GetUuid() != "" && (q.Role == 0 || slices.Contains(user.GetRoles(), q.Role)) {
				entries = append(entries, user)
			}
		}
		if resp.Msg.NextOffset <= q.Offset {
			return entries, nil
		}
		q.Offset = resp.Msg.NextOffset
	}
}

// The service additionally intersects these IDs with dated subgroup memberships.
func (d alertDirectory) Roster(ctx context.Context, group string, course int32) ([]string, error) {
	users, err := d.active(ctx, &mdm.UserDirectoryFetchRequest{
		ProfileKind: "student", Role: mdmenum.UserRole_USER_ROLE_STUDENT, ActiveStudentsOnly: true, StudentGroup: group, Course: course,
	})
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, u := range users {
		for _, e := range u.Students {
			if strings.TrimSpace(e.Group) == group && e.Course == course {
				ids = append(ids, u.Uuid)
				break
			}
		}
	}
	return ids, nil
}

func (d alertDirectory) Instructors(ctx context.Context, ids []string) ([]string, error) {
	wanted := make(map[string]bool, len(ids))
	for _, id := range ids {
		if id != "" {
			wanted[id] = true
		}
	}
	var active []string
	for batch := range slices.Chunk(slices.Sorted(maps.Keys(wanted)), alertPageSize) {
		users, err := d.active(ctx, &mdm.UserDirectoryFetchRequest{Role: mdmenum.UserRole_USER_ROLE_TEACHER, UserUuids: batch})
		if err != nil {
			return nil, err
		}
		for _, user := range users {
			if wanted[user.Uuid] {
				active = append(active, user.Uuid)
				delete(wanted, user.Uuid)
			}
		}
	}
	return active, nil
}

func reviewDepartments(step models.ChangeReviewStep) []mdmenum.UserEmployeeDepartment {
	if step.Stage == en.ChangeStage_CHANGE_STAGE_SCHEDULING || len(step.Scopes) == 0 {
		return []mdmenum.UserEmployeeDepartment{mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_OTDEL_PLANIROVANIYA_I_KONTROLYA_KACHESTVA_OBRAZOVANIYA}
	}
	var departments []mdmenum.UserEmployeeDepartment
	switch step.Stage {
	case en.ChangeStage_CHANGE_STAGE_DEPARTMENT:
		for _, id := range step.Scopes {
			if service.IsDepartment(id) {
				departments = append(departments, mdmenum.UserEmployeeDepartment(id))
			}
		}
	case en.ChangeStage_CHANGE_STAGE_DEANERY:
		for department, faculty := range deaneryFaculties {
			if slices.Contains(step.Scopes, faculty) {
				departments = append(departments, department)
			}
		}
	}
	return departments
}

func (d alertDirectory) Reviewers(ctx context.Context, step models.ChangeReviewStep) ([]service.Actor, error) {
	var reviewers []service.Actor
	seen := map[string]bool{}
	for _, department := range reviewDepartments(step) {
		users, err := d.active(ctx, &mdm.UserDirectoryFetchRequest{ProfileKind: "employee", EmployeeDepartment: department})
		if err != nil {
			return nil, err
		}
		for _, user := range users {
			if seen[user.Uuid] || !slices.ContainsFunc(user.Employees, func(e *mdm.UserDirectoryEmployee) bool { return e.GetDepartment() == department }) {
				continue
			}
			seen[user.Uuid] = true
			actor, err := actorFromMDM(ctx, d.users, d.directory, user.Uuid, nil, schedulaconnect.SchedulaServiceChangeDecideProcedure)
			if connect.CodeOf(err) == connect.CodePermissionDenied {
				continue
			}
			if err != nil {
				return nil, err
			}
			if actor.CanReviewChanges || actor.CanReviewTransfers {
				reviewers = append(reviewers, actor)
			}
		}
	}
	return reviewers, nil
}

func (d alertDirectory) Author(ctx context.Context, id string) (service.Actor, error) {
	actor, err := actorFromMDM(ctx, d.users, d.directory, id, nil, schedulaconnect.SchedulaServiceChangeQueueFetchProcedure)
	if connect.CodeOf(err) == connect.CodePermissionDenied {
		return service.Actor{}, nil
	}
	return actor, err
}
