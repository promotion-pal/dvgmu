package certificate

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/entity"
	mdmpb "fesmu/contract/mdm/service"
	tasks "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestCertificateCatalog(t *testing.T) {
	s, _ := newService(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/internal/certificate-orders/catalog" || r.Header.Get("Authorization") != "Bearer test" {
			t.Errorf("unexpected request %s", r.URL)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		io.WriteString(w, `[{"serviceId":"73001","serviceName":"Справка о стипендии"}]`)
	}))
	defer srv.Close()
	s.documents = NewDocuments(srv.URL, "test")
	for _, ctx := range []context.Context{as("u-meddean", view), as("u-student")} {
		if _, err := s.CertificateCatalog(ctx); code(err) != connect.CodePermissionDenied {
			t.Fatalf("catalog without print access: %v", err)
		}
	}
	got, err := s.CertificateCatalog(as("u-meddean", post))
	if err != nil || len(got.Services) != 1 || got.Services[0].ServiceId != serviceID || got.Services[0].ServiceName != "Справка о стипендии" {
		t.Fatalf("catalog: %v %v", got, err)
	}
}

func TestPrintCertificateUsesPinnedVersion(t *testing.T) {
	for _, test := range []struct {
		name      string
		status    int
		wantError connect.Code
	}{
		{name: "published", status: http.StatusOK},
		{name: "unbound", status: http.StatusNoContent, wantError: connect.CodeFailedPrecondition},
		{name: "renderer unavailable", status: http.StatusServiceUnavailable, wantError: connect.CodeUnavailable},
		{name: "invalid fields", status: http.StatusBadRequest, wantError: connect.CodeInvalidArgument},
	} {
		t.Run(test.name, func(t *testing.T) {
			received := make(chan *mdm.UserFull, 1)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/internal/certificate-orders/document" ||
					r.Header.Get("Authorization") != "Bearer test-certificate-token" {
					http.Error(w, "unexpected request", http.StatusBadRequest)
					return
				}
				var payload struct {
					Profile *mdm.UserFull
					printValues
				}
				if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&payload) != nil ||
					payload.ServiceID != serviceID || payload.VersionID != versionID || payload.Context["order.id"] != "1" ||
					payload.Context["employee.position"] != "" || payload.Context["registry.number"] != "101" ||
					payload.Context["order.task_number"] != "Z-1" {
					http.Error(w, "missing order data", http.StatusBadRequest)
					return
				}
				received <- payload.Profile
				w.WriteHeader(test.status)
				if test.status == http.StatusOK {
					io.WriteString(w, "%PDF-1.7\n")
				}
			}))
			defer srv.Close()
			s, store := newService(t)
			mustOrder(t, s, "u-student")
			s.documents = NewDocuments(srv.URL, "test-certificate-token")
			store.rows[0].TaskNumber = "Z-1"
			s.directory = testDirectory{t: t, position: "  "}
			staff := as("u-meddean", post)
			for _, wrongVersion := range []int64{0, versionID + 1} {
				if _, err := s.CertificatePrint(staff, &pb.CertificatePrintRequest{Id: 1, VersionId: wrongVersion}); code(err) != connect.CodeFailedPrecondition {
					t.Fatalf("accepted version %d: %v", wrongVersion, err)
				}
			}
			result, err := s.CertificatePrint(staff, &pb.CertificatePrintRequest{Id: 1, VersionId: versionID})
			select {
			case profile := <-received:
				if profile.GetStudent().GetRecordBook() == "" || profile.GetUser().GetLastName() == "" || profile.GetUser().GetId() != 0 {
					t.Fatalf("unexpected profile projection: %v", profile)
				}
			default:
				t.Fatal("print did not request the service template")
			}
			wantPDF := test.status == http.StatusOK
			if (store.rows[0].RegistryNumber != "") != wantPDF || (store.rows[0].RegisteredAt != nil) != wantPDF {
				t.Fatalf("unexpected registration: %+v", store.rows[0])
			}
			if !wantPDF {
				if code(err) != test.wantError || store.rows[0].Status != statusOrdered {
					t.Fatalf("failed PDF changed order status: order=%v err=%v", store.rows[0], err)
				}
				return
			}
			if err != nil || result.FileName != "Справка_101.pdf" || string(result.Content) != "%PDF-1.7\n" {
				t.Fatalf("service PDF was not returned: %v %v", result, err)
			}
		})
	}
}

func TestCertificatePrintFields(t *testing.T) {
	want := &tasks.DocumentPrintFields{
		VersionId: versionID, ServiceName: "Справка о стипендии", Paper: true,
		Fields: []*tasks.DocumentField{{Name: "custom", Type: "boolean", Required: true}},
	}
	data, err := proto.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	current, err := proto.Marshal(&tasks.DocumentPrintFields{VersionId: versionID + 1, ServiceName: "Новая справка", Paper: true})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/internal/certificate-orders/document" ||
			r.URL.Query().Get("serviceId") != "73001" || r.Header.Get("Authorization") != "Bearer test-certificate-token" {
			http.Error(w, "unexpected request", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/protobuf")
		switch r.URL.Query().Get("versionId") {
		case "0":
			w.Write(current)
		case "17":
			w.Write(data)
		default:
			t.Error("unexpected version", r.URL)
		}
	}))
	defer srv.Close()
	s, _ := newService(t)
	mustOrder(t, s, "u-student")
	mustOrder(t, s, "u-other")
	s.documents = NewDocuments(srv.URL, "test-certificate-token")
	req := &pb.CertificatePrintFieldsRequest{ServiceId: serviceID}
	if _, err := s.CertificatePrintFields(as("u-meddean", view), req); code(err) != connect.CodePermissionDenied {
		t.Fatalf("view-only user got print access: %v", err)
	}
	staff := as("u-meddean", post)
	got, err := s.CertificatePrintFields(staff, req)
	if err != nil || got.VersionId != versionID+1 {
		t.Fatalf("new print fields: %v %v", got, err)
	}
	got, err = s.CertificatePrintFields(staff, &pb.CertificatePrintFieldsRequest{OrderId: 1})
	if err != nil || !proto.Equal(got, want) {
		t.Fatalf("order print fields: %v %v", got, err)
	}
	if _, err := s.CertificatePrintFields(staff, &pb.CertificatePrintFieldsRequest{OrderId: 2}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("other faculty: %v", err)
	}
	if _, err := s.CertificatePrintFields(staff, &pb.CertificatePrintFieldsRequest{OrderId: 1, ServiceId: serviceID}); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("ambiguous request: %v", err)
	}
}

func TestCertificateOrderChecksActivePublicationAndDelivery(t *testing.T) {
	s, store := newService(t)
	fields, err := proto.Marshal(&tasks.DocumentPrintFields{VersionId: versionID, ServiceName: "Справка о стипендии", Electronic: true, RegistryNumberMaxLength: 6})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Query().Get("versionId") != "0" {
			t.Errorf("order must resolve the current publication: %s", r.URL)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.URL.Query().Get("serviceId") != "73001" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.URL.Query().Get("destination") != "10" {
			t.Errorf("wrong faculty: %s", r.URL)
		}
		w.Write(fields)
	}))
	defer srv.Close()
	s.documents = NewDocuments(srv.URL, "test")
	ctx := as("u-student")
	for _, req := range []*pb.CertificateOrderRequest{
		{ServiceId: serviceID + 1, Copies: 1},
		{ServiceId: serviceID, Copies: 1, DeliveryMethod: "paper"},
		{ServiceId: serviceID, Copies: 1, DeliveryMethod: "electronic", VersionId: versionID - 1},
	} {
		if _, err := s.CertificateOrder(ctx, req); code(err) != connect.CodeFailedPrecondition || len(store.rows) != 0 {
			t.Fatal("invalid order", req, err)
		}
	}
	req := &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1, DeliveryMethod: "electronic", VersionId: versionID}
	if _, err := s.CertificateOrder(as("u-clerk", post), req); code(err) != connect.CodePermissionDenied || len(store.rows) != 0 {
		t.Fatal("staff ordered for self", err)
	}
	resp, err := s.CertificateOrder(ctx, req)
	if err != nil || !resp.Success || resp.Order.VersionId != versionID || resp.Order.ServiceId != serviceID || resp.Order.ServiceName != "Справка о стипендии" {
		t.Fatal("valid order", resp, err)
	}
}

func TestCertificateOrderRejectsShortRegistryNumber(t *testing.T) {
	s, store := newService(t)
	fields, err := proto.Marshal(&tasks.DocumentPrintFields{VersionId: versionID, ServiceName: "Справка", Paper: true, RegistryNumberMaxLength: 2})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write(fields)
	}))
	defer srv.Close()
	s.documents = NewDocuments(srv.URL, "test")
	req := &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1, VersionId: versionID}
	if _, err := s.CertificateOrder(as("u-student"), req); code(err) != connect.CodeFailedPrecondition || len(store.rows) != 0 {
		t.Fatal("accepted order with insufficient registry number length", err)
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

func TestCertificateManualValues(t *testing.T) {
	manual, err := structpb.NewStruct(map[string]any{"custom": false, "count": 0, "choices": []any{"a", "b"}})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			data, err := proto.Marshal(&tasks.DocumentPrintFields{VersionId: versionID, ServiceName: "Справка о стипендии", Paper: true})
			if err != nil || r.URL.Query().Has("destination") {
				t.Errorf("direct issue: %s %v", r.URL, err)
			}
			w.Write(data)
			return
		}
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
	s, store := newService(t)
	s.documents = NewDocuments(srv.URL, "test-certificate-token")
	s.directory = testDirectory{t: t, position: "Декан"}
	at := time.Date(2026, 12, 19, 15, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return at }
	req := &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1, Manual: manual, VersionId: 17}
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
	s.documents = nil
	manual.Fields["count"] = structpb.NewNumberValue(100)
	doc, err := s.CertificatePrint(as("u-clerk", post), &pb.CertificatePrintRequest{Id: issued.Order.Id, Manual: manual, VersionId: 17})
	if err != nil || string(doc.GetContent()) != "%PDF-1.7\n" ||
		doc.Order.RegistryNumber != issued.Order.RegistryNumber || !proto.Equal(doc.Order.RegisteredAt, issued.Order.RegisteredAt) ||
		doc.Order.Status != statusIssued {
		t.Fatalf("reprint: %v %v", doc, err)
	}
}

func TestCertificateWithoutTemplateClient(t *testing.T) {
	s, store := newService(t)
	mustOrder(t, s, "u-student")
	s.documents = nil
	ctx := as("u-meddean", post)
	if _, err := s.CertificatePrintFields(ctx, &pb.CertificatePrintFieldsRequest{OrderId: 1}); code(err) != connect.CodeUnavailable {
		t.Fatalf("expected unavailable print fields: %v", err)
	}
	if _, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1}); code(err) != connect.CodeUnavailable || len(store.rows) != 1 {
		t.Fatalf("unexpected order: %v", err)
	}
	if _, err := s.CertificatePrint(ctx, &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); code(err) != connect.CodeUnavailable || store.rows[0].Status != statusOrdered {
		t.Fatalf("unexpected print fallback: %v", err)
	}
}

func TestCertificatePreviewDoesNotRegister(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload printValues
		if json.NewDecoder(r.Body).Decode(&payload) != nil || !payload.Preview || payload.Context["registry.number"] != "" || payload.VersionID != versionID || payload.ServiceID != serviceID {
			t.Error("wrong preview context")
		}
		io.WriteString(w, "%PDF-1.7\n")
	}))
	defer srv.Close()
	s, store := newService(t)
	mustOrder(t, s, "u-student")
	s.documents = NewDocuments(srv.URL, "test-certificate-token")
	res, err := s.CertificatePreview(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID})
	if err != nil || len(res.GetContent()) == 0 || store.rows[0].Status != statusOrdered || store.rows[0].RegistryNumber != "" || store.rows[0].RegisteredAt != nil {
		t.Fatal(res, err, store.rows[0])
	}
}
