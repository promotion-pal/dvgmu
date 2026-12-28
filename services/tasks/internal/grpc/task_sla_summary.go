package grpc

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
)

func (c *TaskController) GetTaskSlaSummary(ctx context.Context, req *connect.Request[api.GetTaskSlaSummaryRequest]) (*connect.Response[api.GetTaskSlaSummaryResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	rights, err := c.taskAccess(ctx, actor)
	if err != nil {
		return nil, err
	}
	if !rights.CanViewAnalytics {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("task analytics access required"))
	}
	from, err := taskListTimestamp(req.Msg.CreatedFrom, "created_from")
	if err != nil {
		return nil, err
	}
	before, err := taskListTimestamp(req.Msg.CreatedBefore, "created_before")
	if err != nil {
		return nil, err
	}
	applicantDept, err := applicantDepartmentID(req.Msg.ApplicantDepartment)
	if err != nil {
		return nil, err
	}
	filter := models.TaskSLASummaryFilter{
		ApplicantDepartmentID: applicantDept,
		ServiceID:             req.Msg.ServiceId, DirectionID: req.Msg.DirectionId,
		StatusID: req.Msg.StatusId, PriorityID: req.Msg.PriorityId, CreatedFrom: from, CreatedBefore: before,
	}
	var profiles map[string]*access.DirectoryProfile
	if department := req.Msg.AssigneeDepartment; department != nil {
		filter.AssigneeIDs, profiles, err = c.departmentAssignees(ctx, actor.ID, "", filter, *department)
		if err != nil {
			return nil, err
		}
	}
	summary, err := c.service.GetSLASummary(ctx, actor.ID, filter)
	if err != nil {
		return nil, c.rpcError(err, "loading SLA summary failed")
	}
	response := &api.GetTaskSlaSummaryResponse{
		TotalTasks: summary.TotalTasks, OpenInTime: summary.OpenInTime, OpenOverdue: summary.OpenOverdue,
		CompletedInTime: summary.CompletedInTime, CompletedLate: summary.CompletedLate, WithoutDeadline: summary.WithoutDeadline,
		CompletedWithoutDeadline: summary.CompletedWithoutDeadline, WithFirstResponse: summary.WithFirstResponse,
		WithoutFirstResponse: summary.WithoutFirstResponse, AverageFirstResponseSeconds: summary.AverageFirstResponseSeconds,
	}
	for _, queue := range summary.Queues {
		response.Queues = append(response.Queues, &api.TaskQueueSummary{
			QueueCode: queue.QueueCode, QueueName: queue.QueueName,
			Open: queue.Open, Unassigned: queue.Unassigned, Overdue: queue.Overdue,
		})
	}
	if req.Msg.AssigneeDepartment == nil {
		ids := make([]string, 0, len(summary.Assignees))
		for _, assignee := range summary.Assignees {
			ids = append(ids, assignee.AssigneeID)
		}
		profiles, err = c.applicant.LookupDirectoryEntries(ctx, ids)
		if err != nil {
			c.log.Warn("could not load analytics assignee profiles", "error", err)
			response.AssigneeDirectoryUnavailable = true
		}
	}
	for _, assignee := range summary.Assignees {
		profile := profiles[assignee.AssigneeID]
		fullName := ""
		if profile != nil {
			fullName = strings.TrimSpace(profile.FullName)
		}
		employee := &api.TaskAssigneeSummary{
			FullName: fullName, Open: assignee.Open, Completed: assignee.Completed,
			CompletionSeconds: assignee.CompletionSeconds, CompletedWithSla: assignee.CompletedWithSLA,
			CompletedOnTime: assignee.CompletedOnTime, Ratings: assignee.Ratings, RatingSum: assignee.RatingSum,
		}
		if profile != nil {
			employee.DepartmentCodes = profileDepartmentCodes(profile)
		}
		response.Assignees = append(response.Assignees, employee)
	}
	response.ActivityInterval = filter.ActivityInterval()
	response.RatingCounts = make([]int64, 5)
	for _, period := range summary.Activity {
		response.Activity = append(response.Activity, &api.TaskActivityPeriod{
			Date: period.Date, Received: period.Received, Completed: period.Completed,
		})
		for index, count := range [...]int64{period.RatingOne, period.RatingTwo, period.RatingThree, period.RatingFour, period.RatingFive} {
			response.RatingCounts[index] += count
		}
		response.ResultReturns += period.Returns
		response.ResultDisputes += period.Disputes
	}
	if completed := summary.CompletedInTime + summary.CompletedLate; completed > 0 {
		ratio := float64(summary.CompletedInTime) / float64(completed)
		response.CompletionOnTimeRatio = &ratio
	}
	return connect.NewResponse(response), nil
}
