package grpc

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"connectrpc.com/connect"
	files "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	api "fesmu/contract/tasks/service"
	"fesmu/contract/tasks/service/serviceconnect"
	"google.golang.org/protobuf/types/known/structpb"
)

type testDocumentRenderer struct {
	fileconnect.UnimplementedFilesServiceHandler
	t *testing.T
}

func (r testDocumentRenderer) RenderDocument(_ context.Context, req *connect.Request[files.RenderDocumentRequest]) (*connect.Response[files.RenderDocumentResponse], error) {
	if req.Header().Get("Authorization") != "Bearer renderer" || len(req.Msg.Fields) != 4 {
		r.t.Error("unexpected render request")
		return nil, connect.NewError(connect.CodeInvalidArgument, nil)
	}
	for _, field := range req.Msg.Fields {
		if field.Source != "resolved" {
			r.t.Errorf("unresolved field %v", field)
		}
	}
	if req.Msg.ValidateOnly || req.Msg.Fields[0].Value != "Тест" || req.Msg.Fields[1].Value != "3" || !slices.Equal(req.Msg.Fields[2].SelectedCodes, []string{"false"}) {
		r.t.Errorf("unexpected fields %v", req.Msg.Fields)
	}
	return connect.NewResponse(&files.RenderDocumentResponse{Content: []byte("%PDF-test")}), nil
}

func TestDocumentPreviewWithoutDatabase(t *testing.T) {
	t.Setenv("TASKS_DOCUMENT_CATALOG", "")
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	mux := http.NewServeMux()
	mux.Handle(fileconnect.NewFilesServiceHandler(testDocumentRenderer{t: t}))
	controller := &DocumentTemplateController{Log: slog.Default()}
	mux.Handle(serviceconnect.NewDocumentTemplateServiceHandler(controller))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	t.Setenv("DOCUMENT_RENDER_TOKEN", "renderer")
	t.Setenv("PACKAGE_FILES", srv.URL)
	client := serviceconnect.NewDocumentTemplateServiceClient(srv.Client(), srv.URL)
	list, err := client.ListDocumentScenarios(ctx, connect.NewRequest(&api.ListDocumentScenariosRequest{}))
	must(err)
	var cert, task *api.DocumentTarget
	for _, item := range list.Msg.Scenarios {
		if item.Target.Module == "certificates" {
			cert = item.Target
		}
		if item.Target.Module == "tasks" && item.Target.Purpose == "application" {
			task = item.Target
		}
	}
	if cert == nil || task == nil {
		t.Fatal("missing scenarios")
	}
	draft := &api.DocumentDraft{Title: "Справка", Html: `<p>{{student}} {{course}} <span data-option="stipend:true">получает</span> / <span data-option="stipend:false">не получает</span> {{reason}}</p>`,
		Fields: []*api.DocumentField{
			{Name: "student", Label: "ФИО", Type: "text", Source: "mdm.full_name", Required: true},
			{Name: "course", Label: "Курс", Type: "number", Source: "study.course", Required: true, Fallback: true},
			{Name: "stipend", Label: "Стипендия", Type: "boolean", Source: "certificate.scholarship", Display: "underline", Options: []*api.DocumentOption{{Code: "true", Label: "Получает"}, {Code: "false", Label: "Не получает"}}},
			{Name: "reason", Label: "Причина", Type: "text", Source: "manual", Required: true},
		}, Scenarios: []*api.ScenarioBinding{{Target: cert}, {Target: task, Sources: map[string]string{"reason": "form.reason"}}}}
	in := connect.NewRequest(&api.PreviewDocumentRequest{Draft: draft, Target: task, PrepareOnly: true})
	if _, err = client.PreviewDocument(ctx, in); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("certificate source should be unavailable to task: %v", err)
	}
	draft.Scenarios[1].Sources["stipend"] = "manual"
	in.Msg.Target = cert
	in.Msg.Values, err = structpb.NewStruct(map[string]any{"mdm.full_name": "Тест", "certificate.scholarship": false})
	must(err)
	prepared, err := client.PreviewDocument(ctx, in)
	must(err)
	if !slices.Equal(prepared.Msg.Missing, []string{"course", "reason"}) || !slices.Equal(prepared.Msg.Editable, prepared.Msg.Missing) || len(prepared.Msg.Content) > 0 {
		t.Fatal(prepared.Msg)
	}
	in.Msg.PrepareOnly = false
	if _, err = client.PreviewDocument(ctx, in); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("rendered without required inputs")
	}
	in.Msg.Manual, err = structpb.NewStruct(map[string]any{"course": 3, "reason": "В банк"})
	must(err)
	result, err := client.PreviewDocument(ctx, in)
	must(err)
	if string(result.Msg.Content) != "%PDF-test" {
		t.Fatal(result.Msg)
	}
	in.Msg.Target = task
	in.Msg.Values, err = structpb.NewStruct(map[string]any{"mdm.full_name": "Тест", "form.reason": "Документ", "study.course": 3})
	must(err)
	in.Msg.Manual, err = structpb.NewStruct(map[string]any{"stipend": false})
	must(err)
	result, err = client.PreviewDocument(ctx, in)
	must(err)
	if result.Msg.Resolved.Fields["reason"].GetStringValue() != "Документ" {
		t.Fatal("lost form example")
	}
}
