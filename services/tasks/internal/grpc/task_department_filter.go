package grpc

import (
	"context"
	"errors"
	"slices"
	"strconv"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
)

func (c *TaskController) departmentAssignees(ctx context.Context, actor, queue string, filter models.TaskSLASummaryFilter, department int32) ([]string, map[string]*access.DirectoryProfile, error) {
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

func profileDepartmentCodes(profile *access.DirectoryProfile) []int32 {
	var codes []int32
	if profile == nil {
		return codes
	}
	for _, id := range profile.DepartmentIDs {
		if id > 0 && id <= int64(^uint32(0)>>1) {
			code := int32(id)
			if !slices.Contains(codes, code) {
				codes = append(codes, code)
			}
		}
	}
	return codes
}

func applicantDepartmentID(code *int32) (*string, error) {
	if code == nil {
		return nil, nil
	}
	if *code < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("invalid applicant department"))
	}
	if *code == 0 {
		empty := ""
		return &empty, nil
	}
	value := strconv.FormatInt(int64(*code), 10)
	return &value, nil
}
