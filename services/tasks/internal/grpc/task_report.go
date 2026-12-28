package grpc

import (
	"context"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (c *TaskController) GetTaskReports(ctx context.Context, req *connect.Request[api.GetTaskReportsRequest]) (*connect.Response[api.GetTaskReportsResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	reports, err := c.service.GetTaskReports(ctx, actor.ID, req.Msg.Uuid)
	if err != nil {
		return nil, c.taskReadError(err, "loading reports failed")
	}
	response := &api.GetTaskReportsResponse{CanSubmit: reports.CanSubmit, ReportStage: reports.ReportStage}
	for _, report := range reports.Reports {
		item := &api.TaskReport{
			Id: report.ID, AuthorName: report.AuthorName, CreatedAt: timestamppb.New(report.CreatedAt),
			ReturnReason: report.ReturnReason, Accepted: report.AcceptedAt != nil,
		}
		for _, file := range report.Files {
			item.Files = append(item.Files, &api.TaskReportFile{Id: file.ID, Name: file.Name, MainReport: file.MainReport})
		}
		response.Reports = append(response.Reports, item)
	}
	return connect.NewResponse(response), nil
}

func (c *TaskController) SubmitTaskReport(ctx context.Context, req *connect.Request[api.SubmitTaskReportRequest]) (*connect.Response[api.SubmitTaskReportResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	files := []models.TaskReportFile{{Name: req.Msg.GetReport().GetName(), Content: req.Msg.GetReport().GetContent()}}
	for _, item := range req.Msg.GetSupportingFiles() {
		files = append(files, models.TaskReportFile{Name: item.GetName(), Content: item.GetContent()})
	}
	version, err := c.service.SubmitTaskReport(ctx, actor.ID, actor.FullName, req.Msg.Uuid, req.Msg.ExpectedVersion, files)
	if err != nil {
		return nil, c.taskReadError(err, "submitting report failed")
	}
	return connect.NewResponse(&api.SubmitTaskReportResponse{Version: version}), nil
}

func (c *TaskController) DownloadTaskReportFile(ctx context.Context, req *connect.Request[api.DownloadTaskReportFileRequest]) (*connect.Response[api.DownloadTaskReportFileResponse], error) {
	actor, err := c.applicant.Resolve(ctx, req.Header())
	if err != nil {
		return nil, err
	}
	file, err := c.service.DownloadTaskReportFile(ctx, actor.ID, req.Msg.Uuid, req.Msg.FileId)
	if err != nil {
		return nil, c.taskReadError(err, "downloading report file failed")
	}
	response := connect.NewResponse(&api.DownloadTaskReportFileResponse{Name: file.Name, Content: file.Content})
	response.Header().Set("Cache-Control", "private, no-store")
	return response, nil
}
