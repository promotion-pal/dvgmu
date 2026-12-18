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
	draft := &api.DocumentDraft{Title: "Справка", Html: `<p>{{student}} {{course}} <span data-option="stipend:true">получает</span> / <span data-option="stipend:false">не получает</span> {{reason}}</p>`,
		Fields: []*api.DocumentField{
			{Name: "student", Label: "ФИО", Type: "text", Example: structpb.NewStringValue("Тест"), Required: true},
			{Name: "course", Label: "Курс", Type: "number", Required: true},
			{Name: "stipend", Label: "Стипендия", Type: "boolean", Example: structpb.NewBoolValue(false), Display: "underline", Options: []*api.DocumentOption{{Code: "true", Label: "Получает"}, {Code: "false", Label: "Не получает"}}},
			{Name: "reason", Label: "Причина", Type: "text", Required: true},
		}}
	in := connect.NewRequest(&api.PreviewDocumentRequest{Draft: draft, PrepareOnly: true})
	prepared, err := client.PreviewDocument(ctx, in)
	must(err)
	if !slices.Equal(prepared.Msg.Missing, []string{"course", "reason"}) || len(prepared.Msg.Content) > 0 {
		t.Fatal(prepared.Msg)
	}
	in.Msg.PrepareOnly = false
	if _, err = client.PreviewDocument(ctx, in); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("rendered without required inputs")
	}
	values, err := structpb.NewStruct(map[string]any{"course": 3, "reason": "В банк"})
	must(err)
	in.Msg.Values = values
	result, err := client.PreviewDocument(ctx, in)
	must(err)
	if string(result.Msg.Content) != "%PDF-test" {
		t.Fatal(result.Msg)
	}
}
