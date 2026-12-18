package grpc

import (
	"io"
	"log/slog"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/file/internal/service"
	"dvgmu/file/internal/utils/word"
	servicepb "fesmu/contract/file/service"
	mdm "fesmu/contract/mdm/entity"
)

func TestRenderDocumentInternalOnly(t *testing.T) {
	h := &FilesHandler{service: &service.FileService{}}
	req := connect.NewRequest(&servicepb.RenderDocumentRequest{Html: "<p>Проверка</p>", ValidateOnly: true})
	for _, token := range []string{"", "test"} {
		t.Setenv("DOCUMENT_RENDER_TOKEN", token)
		req.Header().Set("Authorization", "Bearer wrong")
		if _, err := h.RenderDocument(t.Context(), req); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("unexpected error: %v", err)
		}
	}
	req.Header().Set("Authorization", "Bearer test")
	if _, err := h.RenderDocument(t.Context(), req); err != nil {
		t.Fatal(err)
	}
}

func TestStudyCertificateValuesInternalOnly(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	gen := word.NewGenerator("", log)
	h := &FilesHandler{service: service.NewFileService(log, nil, nil, nil, nil, gen)}
	req := connect.NewRequest(&servicepb.GetStudyCertificateValuesRequest{Profile: &mdm.UserFull{
		User:    &mdm.User{LastName: "Иванов"},
		Student: &mdm.Student{RecordBook: "1023001", AdmissionYear: 2023, Dean: "И. И. Иванов"},
	}})
	t.Setenv("DOCUMENT_RENDER_TOKEN", "test-render")
	if _, err := h.GetStudyCertificateValues(t.Context(), req); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("unexpected error: %v", err)
	}
	req.Header().Set("Authorization", "Bearer test-render")
	res, err := h.GetStudyCertificateValues(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"last_name": "Иванов", "specialty": "31.05.01 Лечебное дело", "startDate": "01.09.2023",
		"endDate": "30.06.2029", "normativeTerm": "6 лет", "dean": "И. И. Иванов",
	}
	for name, value := range want {
		if got := res.Msg.Values[name]; got != value {
			t.Errorf("%s = %q, want %q", name, got, value)
		}
	}
}
