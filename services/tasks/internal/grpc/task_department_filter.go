package grpc

import (
	"context"
	"errors"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

func (c *TaskController) departmentAssignees(ctx context.Context, actor, queue string, filter models.TaskSLASummaryFilter, department int32) ([]string, map[string]*mdm.UserDirectoryEntry, error) {
	if _, known := mdmenum.UserEmployeeDepartment_name[department]; !known {
		return nil, nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown assignee department"))
	}
	ids, err := c.service.ListReportAssigneeIDs(ctx, actor, queue, filter)
	if err != nil {
		return nil, nil, c.rpcError(err, "listing department assignees failed")
	}
	profiles, err := c.applicant.LookupDirectoryEntries(ctx, ids)
	if err != nil {
		c.log.Warn("could not filter tasks by assignee department", "error", err)
		return nil, nil, connect.NewError(connect.CodeUnavailable, errors.New("employee directory is temporarily unavailable"))
	}
	matching := make([]string, 0, len(ids))
	for _, id := range ids {
		codes := profileDepartmentCodes(profiles[id])
		if slices.Contains(codes, department) || (department == 0 && len(codes) == 0) {
			matching = append(matching, id)
		}
	}
	return matching, profiles, nil
}

func profileDepartmentCodes(profile *mdm.UserDirectoryEntry) []int32 {
	var codes []int32
	for _, employment := range profile.GetEmployees() {
		if code := int32(employment.GetDepartment()); code != 0 && !slices.Contains(codes, code) {
			codes = append(codes, code)
		}
	}
	return codes
}

func applicantDepartmentID(code *int32) (*string, error) {
	if code == nil {
		return nil, nil
	}
	name, known := mdmenum.UserEmployeeDepartment_name[*code]
	if !known {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown applicant department"))
	}
	if *code == 0 {
		name = ""
	}
	return &name, nil
}
