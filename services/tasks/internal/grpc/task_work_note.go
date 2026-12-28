package grpc

import (
	"context"

	"connectrpc.com/connect"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) AddTaskWorkNote(ctx context.Context, req *connect.Request[api.AddTaskWorkNoteRequest]) (*connect.Response[api.AddTaskWorkNoteResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	version, err := c.service.AddWorkNote(ctx, actor.ID, req.Msg.Uuid, req.Msg.ExpectedVersion, req.Msg.Text, actor.FullName)
	if err != nil {
		return nil, c.taskReadError(err, "saving work note failed")
	}
	return connect.NewResponse(&api.AddTaskWorkNoteResponse{Version: version}), nil
}

func (c *TaskController) ListTaskWorkNotes(ctx context.Context, req *connect.Request[api.ListTaskWorkNotesRequest]) (*connect.Response[api.ListTaskWorkNotesResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	notes, next, err := c.service.ListWorkNotes(ctx, actor.ID, req.Msg.Uuid, req.Msg.BeforeId)
	if err != nil {
		return nil, c.taskReadError(err, "loading work notes failed")
	}
	response := &api.ListTaskWorkNotesResponse{NextBeforeId: next}
	for _, note := range notes {
		response.Notes = append(response.Notes, &api.TaskWorkNote{
			Id: note.ID, Text: note.Text, AuthorName: note.AuthorName, CreatedAt: timestamppb.New(note.CreatedAt),
		})
	}
	return connect.NewResponse(response), nil
}
