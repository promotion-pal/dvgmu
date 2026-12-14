package grpc

import (
	"context"
	"errors"
	"path/filepath"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/manualimport"
	rpc "fesmu/contract/schedula/service"
)

func workbookContent(msg *rpc.ImportWorkbookRequest) ([]byte, error) {
	if !strings.EqualFold(filepath.Ext(msg.GetFileName()), ".xlsx") {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("выберите файл Excel в формате .xlsx"))
	}
	content := msg.GetContent()
	if len(content) == 0 || len(content) > manualimport.MaxWorkbookBytes {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("файл Excel должен быть непустым и не больше 700 КиБ"))
	}
	return content, nil
}

func (h *Handler) SubjectImportPreview(ctx context.Context, req *connect.Request[rpc.ImportWorkbookRequest]) (*connect.Response[rpc.SubjectImportPreviewResponse], error) {
	if err := require(actorFromContext(ctx).CanEditCatalog); err != nil {
		return nil, err
	}
	content, err := workbookContent(req.Msg)
	if err != nil {
		return nil, err
	}
	rows, err := manualimport.ParseSubjectMap(content)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	out := &rpc.SubjectImportPreviewResponse{Subjects: make([]*rpc.SubjectImportRow, 0, len(rows))}
	for _, row := range rows {
		out.Subjects = append(out.Subjects, &rpc.SubjectImportRow{
			Source: row.Source, Plan: row.Plan, Code: row.Code, Name: row.Name,
			Department: row.Department, DepartmentCode: row.DepartmentCode, Faculty: row.Faculty, Program: row.Program,
		})
	}
	return connect.NewResponse(out), nil
}

func (h *Handler) RoomImportPreview(ctx context.Context, req *connect.Request[rpc.ImportWorkbookRequest]) (*connect.Response[rpc.RoomImportPreviewResponse], error) {
	if err := require(actorFromContext(ctx).CanImportRooms); err != nil {
		return nil, err
	}
	content, err := workbookContent(req.Msg)
	if err != nil {
		return nil, err
	}
	rows, err := manualimport.ParseRoomScreen(content)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	out := &rpc.RoomImportPreviewResponse{Rooms: make([]*rpc.RoomImportRow, 0, len(rows))}
	for _, row := range rows {
		out.Rooms = append(out.Rooms, &rpc.RoomImportRow{
			Source: row.Source, Site: row.Site, Address: row.Address, Number: row.Number, Name: row.Name,
			Department: row.Department, Capacity: row.Capacity, Clinical: row.Clinical, Kind: row.Kind, CapacityText: row.CapacityText,
		})
	}
	return connect.NewResponse(out), nil
}
