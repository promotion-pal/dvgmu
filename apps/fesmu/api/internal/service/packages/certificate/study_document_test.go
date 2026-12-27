package certificate

import (
	"context"
	"encoding/json"
	mdmpb "fesmu/contract/mdm/service"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/service/v1"
	fileenum "fesmu/contract/file/enum"
	mdm "fesmu/contract/mdm/entity"
	tasks "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestPrintStudyCertificateUsesServiceTemplate(t *testing.T) {
	study := fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE
	enrollment := fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT
	for _, test := range []struct {
		name       string
		kind       fileenum.FileGenerateType
		status     int
		wantPDF    bool
		wantError  bool
		requisites map[string]string
	}{
		{name: "published", kind: study, status: http.StatusOK, wantPDF: true},
		{name: "requisites", kind: study, status: http.StatusOK, wantPDF: true, requisites: map[string]string{"order_number": "Т-42", "order_date": "2026-08-28"}},
		{name: "unbound", kind: study, status: http.StatusNoContent},
		{name: "renderer unavailable", kind: study, status: http.StatusServiceUnavailable, wantError: true},
		{name: "enrollment", kind: enrollment, status: http.StatusOK, wantPDF: true, requisites: map[string]string{"order_number": "П-9", "order_date": "2026-09-01"}},
		{name: "unpublished enrollment", kind: enrollment, status: http.StatusNoContent, wantError: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			path, filename := "study-document", "Справка_об_обучении.pdf"
			if test.kind == enrollment {
				path, filename = "enrollment-document", "Справка_о_зачислении.pdf"
			}
			received := make(chan *mdm.UserFull, 1)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/internal/certificate-orders/"+path ||
					r.Header.Get("Authorization") != "Bearer test-certificate-token" {
					http.Error(w, "unexpected request", http.StatusBadRequest)
					return
				}
				payload := struct {
					Profile    *mdm.UserFull
					Requisites map[string]string
					Context    map[string]string
				}{}
				if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&payload) != nil ||
					!maps.Equal(test.requisites, payload.Requisites) || payload.Context["order.id"] != "1" || payload.Context["employee.position"] != "" ||
					payload.Context["registry.number"] != "101" || payload.Context["order.task_number"] != "Z-1" {
					http.Error(w, "missing requisites or order data", http.StatusBadRequest)
					return
				}
				received <- payload.Profile
				w.WriteHeader(test.status)
				if test.wantPDF {
					io.WriteString(w, "%PDF-1.7\n")
				}
			}))
			defer srv.Close()
			s, store := newService()
			s.study = NewStudyDocuments(srv.URL, "test-certificate-token")
			mustOrder(t, s, "u-student")
			store.rows[0].Type = test.kind
			store.rows[0].TaskNumber = "Z-1"
			s.directory = testDirectory{t: t, position: "  "}
			result, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, Requisites: test.requisites})
			select {
			case profile := <-received:
				if profile.GetStudent().GetRecordBook() == "" || profile.GetUser().GetLastName() == "" || profile.GetUser().GetId() != 0 {
					t.Fatalf("unexpected profile projection: %v", profile)
				}
			default:
				t.Fatal("print did not request the service template")
			}
			if (store.rows[0].RegistryNumber != "") != test.wantPDF || (store.rows[0].RegisteredAt != nil) != test.wantPDF {
				t.Fatalf("unexpected registration: %+v", store.rows[0])
			}
			if test.wantError {
				if connect.CodeOf(err) != connect.CodeUnavailable || store.rows[0].Status != statusOrdered {
					t.Fatalf("failed PDF changed order status: order=%v err=%v", store.rows[0], err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if test.wantPDF && (result.FileName != filename || string(result.Content) != "%PDF-1.7\n") {
				t.Fatalf("service PDF was not returned: %v", result)
			}
			if !test.wantPDF && len(result.Content) == 0 {
				t.Fatal("expected legacy document")
			}
		})
	}
}

func TestCertificatePrintFields(t *testing.T) {
	want := &tasks.DocumentPrintFields{
		VersionId: 17,
		Fields:    []*tasks.DocumentField{{Name: "custom", Type: "boolean", Required: true}},
	}
	data, err := proto.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/certificate-orders/enrollment-document" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodGet || r.URL.Path != "/internal/certificate-orders/study-document" ||
			r.Header.Get("Authorization") != "Bearer test-certificate-token" {
			http.Error(w, "unexpected request", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/protobuf")
		w.Write(data)
	}))
	defer srv.Close()
	s, _ := newService()
	s.study = NewStudyDocuments(srv.URL, "test-certificate-token")
	req := &pb.CertificatePrintFieldsRequest{Type: fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE}
	if _, err := s.CertificatePrintFields(as("u-meddean", view), req); code(err) != connect.CodePermissionDenied {
		t.Fatalf("view-only user got print access: %v", err)
	}
	got, err := s.CertificatePrintFields(as("u-meddean", post), req)
	if err != nil || !proto.Equal(got, want) {
		t.Fatalf("print fields: %v %v", got, err)
	}
	req.Type = enrollment
	got, err = s.CertificatePrintFields(as("u-meddean", post), req)
	if err != nil || got.GetVersionId() != 0 || len(got.GetFields()) != 0 {
		t.Fatalf("unexpected fields for enrollment: %v %v", got, err)
	}
}

type testDirectory struct {
	t        *testing.T
	position string
}

func (d testDirectory) Fetch(_ context.Context, q *mdmpb.UserDirectoryFetchRequest) (*mdmpb.UserDirectoryFetchResponse, error) {
	if len(q.UserUuids) != 1 || q.UserUuids[0] != "u-meddean" || q.ProfileKind != "employee" || q.Limit != 1 {
		d.t.Fatalf("invalid directory lookup: %v", q)
	}
	return &mdmpb.UserDirectoryFetchResponse{Users: []*mdmpb.UserDirectoryEntry{{Uuid: q.UserUuids[0], Employees: []*mdmpb.UserDirectoryEmployee{{Position: d.position}}}}}, nil
}

func TestStudyCertificateManualValues(t *testing.T) {
	study := fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE
	manual, err := structpb.NewStruct(map[string]any{"custom": false, "count": 0, "choices": []any{"a", "b"}})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			Profile   *mdm.UserFull
			Manual    *structpb.Struct
			Context   map[string]string
			VersionID int64 `json:"versionId"`
		}
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
			json.NewDecoder(r.Body).Decode(&payload) != nil || !proto.Equal(payload.Manual, manual) ||
			payload.Context["employee.position"] != "Декан" || payload.Context["employee.department"] != "Деканат лечебного факультета" ||
			payload.Context["employee.full_name"] != "Кто-то u-meddean" || payload.Context["registry.number"] != "101" ||
			payload.Context["registry.date"] != "20.12.2026" || payload.Context["order.date"] != "20.12.2026" ||
			payload.Context["order.id"] != "1" || payload.Context["order.group"] != "101" || payload.Context["order.faculty"] != "Лечебный факультет" ||
			payload.Context["order.copies"] != "1" || payload.Context["order.delivery"] != "Бумажная" ||
			payload.VersionID != 17 || payload.Profile.GetStudent().GetGroup() != "101" || payload.Profile.GetUser().GetId() != 0 {
			http.Error(w, "invalid manual fields or profile", http.StatusBadRequest)
			return
		}
		io.WriteString(w, "%PDF-1.7\n")
	}))
	defer srv.Close()
	s, store := newService()
	s.study = NewStudyDocuments(srv.URL, "test-certificate-token")
	s.directory = testDirectory{t: t, position: "Декан"}
	at := time.Date(2026, 12, 19, 15, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return at }
	req := &pb.CertificateOrderRequest{Type: study, Copies: 1, Manual: manual, VersionId: 17}
	if _, err := s.CertificateOrder(as("u-student"), req); code(err) != connect.CodeInvalidArgument || len(store.rows) != 0 {
		t.Fatalf("student supplied manual fields: %v", err)
	}
	staff := as("u-meddean", post)
	req.UserId = studentID
	issued, err := s.CertificateOrder(staff, req)
	if err != nil || !issued.GetSuccess() || issued.GetOrder().GetStatus() != statusIssued {
		t.Fatalf("immediate issue: %v %v", issued, err)
	}
	if issued.Order.RegistryNumber != "101" || !issued.Order.RegisteredAt.AsTime().Equal(at) {
		t.Fatal("missing registry data")
	}
	at = at.Add(24 * time.Hour)
	doc, err := s.CertificatePrint(staff, &pb.CertificatePrintRequest{Id: issued.Order.Id, Manual: manual, VersionId: 17})
	if err != nil || string(doc.GetContent()) != "%PDF-1.7\n" ||
		doc.Order.RegistryNumber != issued.Order.RegistryNumber || !proto.Equal(doc.Order.RegisteredAt, issued.Order.RegisteredAt) ||
		doc.Order.Status != statusIssued {
		t.Fatalf("reprint: %v %v", doc, err)
	}
}

func TestStudyCertificateNoFallbackWithPrintValues(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	s, store := newService()
	s.study = NewStudyDocuments(srv.URL, "token")
	mustOrder(t, s, "u-student")
	store.rows[0].Type = fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE
	staff := as("u-meddean", post)
	fields, err := s.CertificatePrintFields(staff, &pb.CertificatePrintFieldsRequest{Type: store.rows[0].Type})
	if err != nil || fields.GetVersionId() != 0 || len(fields.GetFields()) != 0 {
		t.Fatalf("unbound service: %v %v", fields, err)
	}
	for _, req := range []*pb.CertificatePrintRequest{
		{Id: 1, VersionId: 17},
		{Id: 1, Manual: &structpb.Struct{Fields: map[string]*structpb.Value{"custom": structpb.NewBoolValue(false)}}},
	} {
		if _, err := s.CertificatePrint(staff, req); err == nil || store.rows[0].Status != statusOrdered {
			t.Fatalf("fallback dropped template or fields: %v %v", req, err)
		}
	}
}

func TestEnrollmentWithoutTemplateClient(t *testing.T) {
	s, store := newService()
	mustOrder(t, s, "u-student")
	store.rows[0].Type = enrollment
	ctx := as("u-meddean", post)
	if _, err := s.CertificatePrintFields(ctx, &pb.CertificatePrintFieldsRequest{Type: enrollment}); code(err) != connect.CodeUnavailable {
		t.Fatalf("expected unavailable print fields: %v", err)
	}
	if _, err := s.CertificatePrint(ctx, &pb.CertificatePrintRequest{Id: 1}); code(err) != connect.CodeUnavailable || store.rows[0].Status != statusOrdered {
		t.Fatalf("unexpected enrollment fallback: %v", err)
	}
}

func TestCertificatePreviewDoesNotRegister(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload printValues
		if json.NewDecoder(r.Body).Decode(&payload) != nil || payload.Context["registry.number"] != "ЧЕРНОВИК" || payload.VersionID != 9 {
			t.Error("wrong preview context")
		}
		io.WriteString(w, "%PDF-1.7\n")
	}))
	defer srv.Close()
	s, store := newService()
	s.study = NewStudyDocuments(srv.URL, "test-certificate-token")
	mustOrder(t, s, "u-student")
	res, err := s.CertificatePreview(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: 9})
	if err != nil || len(res.GetContent()) == 0 || store.rows[0].Status != statusOrdered || store.rows[0].RegistryNumber != "" || store.rows[0].RegisteredAt != nil {
		t.Fatal(res, err, store.rows[0])
	}
}
