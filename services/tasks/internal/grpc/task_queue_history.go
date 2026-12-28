package grpc

import (
	"context"
	"encoding/json"
	"maps"
	"slices"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) GetQueueTaskHistory(ctx context.Context, req *connect.Request[api.GetQueueTaskHistoryRequest]) (*connect.Response[api.GetQueueTaskHistoryResponse], error) {
	const failureMessage = "loading queue task history failed"
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	events, next, err := c.service.GetQueueTaskHistory(ctx, actor.ID, req.Msg.QueueCode, req.Msg.Uuid, req.Msg.AfterId)
	if err != nil {
		return nil, c.taskReadError(err, failureMessage)
	}
	response := &api.GetQueueTaskHistoryResponse{NextAfterId: next}
	userIDs := make(map[string]struct{})
	for _, event := range events {
		var data struct {
			models.TaskScheduleHistoryData
			PreviousAssigneeUUID *string `json:"previous_assignee_uuid"`
			AssigneeUUID         *string `json:"assignee_uuid"`
			FromQueueCode        *string `json:"from_queue_code"`
			ToQueueCode          *string `json:"to_queue_code"`
			Reason               *string `json:"reason"`
		}
		if err := json.Unmarshal([]byte(event.Data), &data); err != nil {
			return nil, c.rpcError(err, failureMessage)
		}
		response.Events = append(response.Events, &api.QueueTaskHistoryEvent{
			Id: event.ID, Kind: event.Kind, ActorUuid: event.ActorID, CreatedAt: timestamppb.New(event.CreatedAt),
			PreviousAssigneeUuid: data.PreviousAssigneeUUID, AssigneeUuid: data.AssigneeUUID,
			FromQueueCode: data.FromQueueCode, ToQueueCode: data.ToQueueCode, Reason: data.Reason,
			PreviousPriorityId: data.PreviousPriorityID, PriorityId: data.PriorityID,
			PreviousDueAt: optionalTimestamp(data.PreviousDueAt), DueAt: optionalTimestamp(data.DueAt),
		})
		for _, id := range []*string{event.ActorID, data.PreviousAssigneeUUID, data.AssigneeUUID} {
			if id != nil && *id != "" {
				userIDs[*id] = struct{}{}
			}
		}
	}

	names := c.applicant.LookupUserNames(ctx, slices.Collect(maps.Keys(userIDs)))
	for _, event := range response.Events {
		event.ActorFullName = names[event.GetActorUuid()]
		event.PreviousAssigneeFullName = names[event.GetPreviousAssigneeUuid()]
		event.AssigneeFullName = names[event.GetAssigneeUuid()]
	}
	return connect.NewResponse(response), nil
}
