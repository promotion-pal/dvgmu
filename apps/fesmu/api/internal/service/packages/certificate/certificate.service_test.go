package certificate

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/faculty"
	pb "fesmu/contract/fesmu/service/v1"
	entity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdmpb "fesmu/contract/mdm/service"
	tasks "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
)

const (
	studentID = 501 // лечебный (зачётка 10…)
	otherID   = 502 // педиатрический (20…)
	noBookID  = 503 // зачётки нет
	clerkID   = 900 // без деканата — все факультеты
	medDeanID = 901 // деканат лечебного
	serviceID = 73001
	versionID = 17
)

var students = map[int64]struct{ name, book, group string }{
	studentID: {"Иванов", "1023001", "101"},
	otherID:   {"Петров", "2024015", "205"},
	noBookID:  {"Сидоров", "", ""},
	clerkID:   {"Сидорова", "", ""},
}

type fakeMDM struct{}

func (fakeMDM) UserFetchByID(_ context.Context, req *connect.Request[mdmpb.UserFetchByIDRequest]) (*connect.Response[mdmpb.UserFetchByIDResponse], error) {
	st, ok := students[req.Msg.GetId()]
	if !ok {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("no user"))
	}
	role := mdmenum.UserRole_USER_ROLE_STUDENT
	if req.Msg.GetId() == clerkID {
		role = mdmenum.UserRole_USER_ROLE_STAFF
	}
	return connect.NewResponse(&mdmpb.UserFetchByIDResponse{
		Profile: &entity.UserFull{
			User:    &entity.User{Id: req.Msg.GetId(), LastName: st.name, FirstName: "И.", Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{role}},
			Student: &entity.Student{RecordBook: st.book, Group: st.group},
		},
	}), nil
}

func (fakeMDM) UserFetchByUUID(_ context.Context, req *connect.Request[mdmpb.UserFetchByUUIDRequest]) (*connect.Response[mdmpb.UserFetchByUUIDResponse], error) {
	users := map[string]*entity.User{
		"u-student": {Id: studentID},
		"u-other":   {Id: otherID},
		"u-clerk":   {Id: clerkID},
		"u-meddean": {Id: medDeanID},
	}
	u := users[req.Msg.GetUuid()]
	u.Status = mdmenum.UserStatus_USER_STATUS_ACTIVE
	u.LastName, u.FirstName = "Кто-то", req.Msg.GetUuid()
	response := &mdmpb.UserFetchByUUIDResponse{User: u}
	if req.Msg.GetUuid() == "u-meddean" {
		response.Departments = []mdmenum.UserEmployeeDepartment{
			mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA,
		}
	}
	return connect.NewResponse(response), nil
}

type fakeStore struct {
	rows      []*models.CertificateOrder
	documents map[int64][]byte
}

func (f *fakeStore) CertificateRegistryNumberLength(context.Context) (int32, error) {
	return int32(len(strconv.Itoa(len(f.rows) + 101))), nil
}

func (f *fakeStore) CertificateOrderCreate(_ context.Context, o *models.CertificateOrder) error {
	o.ID = int64(len(f.rows) + 1)
	o.CreatedAt = time.Now()
	f.rows = append(f.rows, o)
	return nil
}

func (f *fakeStore) CertificateOrderPrint(ctx context.Context, order *models.CertificateOrder, by string, at time.Time, render func(*models.CertificateOrder) ([]byte, error)) ([]byte, error) {
	fresh := order.ID == 0
	if fresh {
		order.ID, order.CreatedAt = int64(len(f.rows)+1), at
	}
	if order.RegistryNumber != "" {
		return f.documents[order.ID], nil
	}
	order.RegistryNumber, order.RegisteredAt = strconv.FormatInt(order.ID+100, 10), &at
	pdf, err := render(order)
	if err != nil {
		return nil, err
	}
	f.documents[order.ID] = pdf
	if fresh {
		f.rows = append(f.rows, order)
		return pdf, nil
	}
	row := f.row(order.ID)
	row.RegistryNumber, row.RegisteredAt = order.RegistryNumber, order.RegisteredAt
	return pdf, f.CertificateOrderMarkReady(ctx, order.ID, by, at)
}

func (f *fakeStore) CertificateOrderFetch(_ context.Context, status pb.CertificateOrderStatus, taskNumber string) ([]*models.CertificateOrder, error) {
	var out []*models.CertificateOrder
	for _, r := range f.rows {
		if taskNumber != "" && r.TaskNumber != taskNumber {
			continue
		}
		if status == pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_UNSPECIFIED || r.Status == status {
			cp := *r
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (f *fakeStore) CertificateOrderFetchByStudent(_ context.Context, id int64) ([]*models.CertificateOrder, error) {
	var out []*models.CertificateOrder
	for _, r := range f.rows {
		if r.StudentMdmID == id {
			cp := *r
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (f *fakeStore) row(id int64) *models.CertificateOrder {
	for _, r := range f.rows {
		if r.ID == id {
			return r
		}
	}
	return nil
}

func (f *fakeStore) CertificateOrderByID(_ context.Context, id int64) (*models.CertificateOrder, error) {
	if r := f.row(id); r != nil {
		cp := *r
		return &cp, nil
	}
	return nil, models.ErrCertificateOrderNotFound
}

func (f *fakeStore) CertificateOrderMarkReady(_ context.Context, id int64, by string, at time.Time) error {
	if r := f.row(id); r.Status == statusOrdered {
		r.Status, r.PreparedBy, r.ReadyAt = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY, by, &at
	}
	return nil
}

func (f *fakeStore) CertificateOrderMarkIssued(_ context.Context, id int64, by, actorID string, at time.Time) error {
	if r := f.row(id); r.Status == statusReady && r.DeliveryMethod == "paper" {
		r.Status, r.IssuedBy, r.IssuedAt = statusIssued, by, &at
	}
	return nil
}

func (f *fakeStore) CertificateOrderCancel(_ context.Context, id int64, reason, by string) error {
	if r := f.row(id); r.Status != statusIssued {
		r.Status, r.CancelReason, r.PreparedBy = statusCancelled, reason, by
	}
	return nil
}

func newService(t *testing.T) (*Service, *fakeStore) {
	t.Helper()
	data, err := proto.Marshal(&tasks.DocumentPrintFields{
		ServiceName: "Справка о стипендии", VersionId: versionID, Paper: true, Electronic: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/certificate-orders/document" || r.Header.Get("Authorization") != "Bearer test" {
			t.Errorf("unexpected request: %s", r.URL)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.Method == http.MethodGet {
			if r.URL.Query().Get("serviceId") != strconv.Itoa(serviceID) {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Write(data)
			return
		}
		io.WriteString(w, "%PDF-1.7")
	}))
	t.Cleanup(srv.Close)
	store := &fakeStore{documents: make(map[int64][]byte)}
	return NewService(slog.New(slog.NewTextHandler(io.Discard, nil)), fakeMDM{}, store, NewDocuments(srv.URL, "test"), nil), store
}

func as(uuid string, perms ...string) context.Context {
	return auth.WithUser(context.Background(), &auth.User{UUID: uuid, Permissions: perms})
}

var (
	view = auth.Perm(auth.SectionCertificate, auth.ActionFetch)
	post = auth.Perm(auth.SectionCertificate, auth.ActionPost)
)

func code(err error) connect.Code { return connect.CodeOf(err) }

func mustOrder(t *testing.T, s *Service, who string) {
	t.Helper()
	resp, err := s.CertificateOrder(as(who), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1})
	if err != nil || !resp.GetSuccess() {
		t.Fatalf("order as %s: %v %v", who, resp, err)
	}
}

func TestFacultyFromRecordBook(t *testing.T) {
	cases := map[string]int32{"1023001": faculty.Medical, "2024015": faculty.Pediatric, "3021001": faculty.Dental,
		"4020001": faculty.Pharmacy, "7120001": faculty.Humanities, "9920001": faculty.Unknown, "": faculty.Unknown, "1": faculty.Unknown, "ab12": faculty.Unknown}
	for book, want := range cases {
		if got := faculty.FromRecordBook(book); got != want {
			t.Errorf("%q: got %d, want %d", book, got, want)
		}
	}
}

func TestOrder_StudentGetsReceiptWithoutDocument(t *testing.T) {
	s, store := newService(t)
	resp, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 2})
	if err != nil || !resp.GetSuccess() || len(resp.GetContent()) != 0 || resp.GetFileName() != "" || resp.GetOrder().GetId() != 1 || resp.GetOrder().GetStatus() != statusOrdered {
		t.Fatalf("expected receipt without file: %v %v", resp, err)
	}
	o := store.rows[0]
	if o.ServiceID != serviceID || o.VersionID != versionID || o.ServiceName != "Справка о стипендии" || o.TaskAuthor != "u-student" || o.StudentMdmID != studentID || o.Status != statusOrdered || o.Copies != 2 || o.FacultyCode != faculty.Medical || o.Group != "101" {
		t.Fatalf("journal row: %+v", o)
	}

	mine, err := s.CertificateMyFetch(as("u-student"), &pb.CertificateMyFetchRequest{})
	if err != nil || len(mine.GetOrders()) != 1 || mine.GetOrders()[0].GetFaculty() != "Лечебный факультет" {
		t.Fatalf("my orders: %v %v", mine, err)
	}
	theirs, _ := s.CertificateMyFetch(as("u-other"), &pb.CertificateMyFetchRequest{})
	if len(theirs.GetOrders()) != 0 {
		t.Fatal("another student sees someone else's order")
	}
}

func TestOrder_SelfOnlyWithoutRight(t *testing.T) {
	s, store := newService(t)
	_, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{UserId: otherID, ServiceId: serviceID, Copies: 1})
	if code(err) != connect.CodePermissionDenied || len(store.rows) != 0 {
		t.Fatalf("other without right: err=%v rows=%d", err, len(store.rows))
	}
}

func TestOrder_OnBehalfIssuedWithFile(t *testing.T) {
	s, store := newService(t)
	resp, err := s.CertificateOrder(as("u-clerk", post), &pb.CertificateOrderRequest{UserId: otherID, ServiceId: serviceID, Copies: 1})
	if err != nil || !resp.GetSuccess() || len(resp.GetContent()) == 0 {
		t.Fatalf("on behalf: %v %v", resp, err)
	}
	if o := store.rows[0]; o.Status != statusIssued || o.IssuedAt == nil || o.FacultyCode != faculty.Pediatric {
		t.Fatalf("on-behalf order must be issued at once: %+v", o)
	}
}

func TestOrder_DeniesOtherFacultyBeforeRendering(t *testing.T) {
	s, store := newService(t)
	s.documents = nil
	_, err := s.CertificateOrder(as("u-meddean", post), &pb.CertificateOrderRequest{UserId: otherID, ServiceId: serviceID, Copies: 1})
	if code(err) != connect.CodePermissionDenied || len(store.rows) != 0 {
		t.Fatalf("outside faculty: %v", err)
	}
}

func TestOrder_RejectsBadInput(t *testing.T) {
	s, _ := newService(t)
	if _, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{Copies: 1}); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing service: %v", err)
	}
	if _, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 50}); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("50 copies: %v", err)
	}
	if _, err := s.CertificateOrder(context.Background(), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: 1}); code(err) != connect.CodeUnauthenticated {
		t.Fatalf("no user: %v", err)
	}
}

func TestJournal_DeaneryScope(t *testing.T) {
	s, _ := newService(t)
	mustOrder(t, s, "u-student") // лечебный, id 1
	mustOrder(t, s, "u-other")   // педиатрический, id 2

	if _, err := s.CertificateFetch(as("u-student"), &pb.CertificateFetchRequest{}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("student must not see the journal: %v", err)
	}

	dean, err := s.CertificateFetch(as("u-meddean", view), &pb.CertificateFetchRequest{})
	if err != nil || len(dean.GetOrders()) != 1 || dean.GetOrders()[0].GetStudentMdmId() != studentID || dean.GetAllFaculties() {
		t.Fatalf("medical deanery sees only its faculty: %v %v", dean, err)
	}
	if len(dean.GetFaculties()) != 1 || dean.GetFaculties()[0] != "Лечебный факультет" {
		t.Fatalf("faculties: %v", dean.GetFaculties())
	}

	all, err := s.CertificateFetch(as("u-clerk", view), &pb.CertificateFetchRequest{})
	if err != nil || len(all.GetOrders()) != 2 || !all.GetAllFaculties() {
		t.Fatalf("staff without a deanery sees all: %v %v", all, err)
	}
	admin := auth.WithUser(context.Background(), &auth.User{UUID: "u-meddean", Roles: []string{auth.RoleAdmin}})
	if a, err := s.CertificateFetch(admin, &pb.CertificateFetchRequest{}); err != nil || len(a.GetOrders()) != 2 {
		t.Fatalf("admin sees all: %v %v", a, err)
	}

	// Чужой факультет — ни печати, ни выдачи, ни отклонения.
	if _, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 2}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("print other faculty: %v", err)
	}
	if _, err := s.CertificateIssue(as("u-meddean", post), &pb.CertificateIssueRequest{Id: 2}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("issue other faculty: %v", err)
	}
	if _, err := s.CertificateCancel(as("u-meddean", post), &pb.CertificateCancelRequest{Id: 2, Reason: "x"}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("cancel other faculty: %v", err)
	}
}

func TestFlow_PrintReadyIssue(t *testing.T) {
	s, store := newService(t)
	mustOrder(t, s, "u-student")

	if _, err := s.CertificatePrint(as("u-meddean", view), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("print with only view: %v", err)
	}
	if _, err := s.CertificateIssue(as("u-meddean", post), &pb.CertificateIssueRequest{Id: 1}); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("issue without registration: %v", err)
	}
	printed, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID})
	if err != nil || len(printed.GetContent()) == 0 || printed.GetOrder().GetStatus() != pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY || printed.GetOrder().GetReadyAt() == nil {
		t.Fatalf("print: %v %v", printed, err)
	}
	firstReady := *store.rows[0].ReadyAt
	if _, err := s.CertificateIssue(as("u-student", post), &pb.CertificateIssueRequest{Id: 1}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("self issue: %v", err)
	}

	// Перепечатка — статус и время «готова» не меняются.
	if _, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); err != nil {
		t.Fatal(err)
	}
	if !store.rows[0].ReadyAt.Equal(firstReady) {
		t.Fatal("reprint changed ready time")
	}

	issued, err := s.CertificateIssue(as("u-meddean", post), &pb.CertificateIssueRequest{Id: 1})
	if err != nil || issued.GetOrder().GetStatus() != statusIssued || len(issued.GetContent()) != 0 {
		t.Fatalf("issue: %v %v", issued, err)
	}
	if duplicate, err := s.CertificateIssue(as("u-clerk", post), &pb.CertificateIssueRequest{Id: 1}); err != nil ||
		duplicate.Order.IssuedBy != issued.Order.IssuedBy || !proto.Equal(duplicate.Order.IssuedAt, issued.Order.IssuedAt) {
		t.Fatalf("duplicate issue changed the receipt: %v %v", duplicate, err)
	}
	// Even a user with printing rights may not reprint their own order.
	for _, ctx := range []context.Context{as("u-student"), as("u-student", post)} {
		if _, err := s.CertificatePrint(ctx, &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); code(err) != connect.CodePermissionDenied {
			t.Fatalf("self reprint: %v", err)
		}
	}
	// Студент видит «выдана».
	mine, _ := s.CertificateMyFetch(as("u-student"), &pb.CertificateMyFetchRequest{})
	if mine.GetOrders()[0].GetStatus() != statusIssued {
		t.Fatalf("student status: %v", mine.GetOrders()[0].GetStatus())
	}
	// Выданную не отклонить.
	if _, err := s.CertificateCancel(as("u-meddean", post), &pb.CertificateCancelRequest{Id: 1, Reason: "ошибка"}); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("cancel issued: %v", err)
	}
}

func TestFlow_Cancel(t *testing.T) {
	s, _ := newService(t)
	mustOrder(t, s, "u-student")

	if _, err := s.CertificateCancel(as("u-meddean", post), &pb.CertificateCancelRequest{Id: 1, Reason: "  "}); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("cancel without reason: %v", err)
	}
	c, err := s.CertificateCancel(as("u-meddean", post), &pb.CertificateCancelRequest{Id: 1, Reason: "Нет данных о зачислении"})
	if err != nil || c.GetOrder().GetStatus() != statusCancelled || c.GetOrder().GetCancelReason() != "Нет данных о зачислении" {
		t.Fatalf("cancel: %v %v", c, err)
	}
	if _, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("print cancelled: %v", err)
	}
	if _, err := s.CertificateIssue(as("u-meddean", post), &pb.CertificateIssueRequest{Id: 1}); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("issue cancelled: %v", err)
	}
}

func TestJournal_UnknownFacultyOnlyForAll(t *testing.T) {
	s, store := newService(t)
	store.rows = append(store.rows, &models.CertificateOrder{ID: 1, StudentMdmID: noBookID, Status: statusOrdered, ServiceID: serviceID})
	mustOrder(t, s, "u-student")

	dean, _ := s.CertificateFetch(as("u-meddean", view), &pb.CertificateFetchRequest{})
	if len(dean.GetOrders()) != 1 || dean.GetOrders()[0].GetId() != 2 {
		t.Fatalf("deanery sees only its faculty: %v", dean.GetOrders())
	}
	all, _ := s.CertificateFetch(as("u-clerk", view), &pb.CertificateFetchRequest{})
	if len(all.GetOrders()) != 2 || all.GetOrders()[0].GetFaculty() != "" {
		t.Fatalf("unknown faculty visible to all-faculty staff: %v", all.GetOrders())
	}
}

func TestDeliveryMethod(t *testing.T) {
	for _, tc := range []struct {
		method string
		copies int32
		want   string
	}{
		{"", 2, "paper"}, {"paper", 3, "paper"}, {"electronic", 1, "electronic"}, {"electronic", 2, ""}, {"unknown", 1, ""},
	} {
		s, store := newService(t)
		resp, err := s.CertificateOrder(as("u-student"), &pb.CertificateOrderRequest{ServiceId: serviceID, Copies: tc.copies, DeliveryMethod: tc.method})
		if tc.want == "" {
			if code(err) != connect.CodeInvalidArgument || len(store.rows) != 0 {
				t.Errorf("%+v: %v", tc, err)
			}
			continue
		}
		if err != nil || !resp.GetSuccess() || len(resp.GetContent()) != 0 || resp.GetFileName() != "" || resp.GetOrder().GetDeliveryMethod() != tc.want {
			t.Fatalf("unexpected receipt: %v %v", resp, err)
		}
		if _, err := s.CertificatePrint(as("u-student"), &pb.CertificatePrintRequest{Id: resp.Order.Id}); code(err) != connect.CodePermissionDenied {
			t.Fatalf("student print: %v", err)
		}
		mine, err := s.CertificateMyFetch(as("u-student"), &pb.CertificateMyFetchRequest{})
		if err != nil || len(mine.GetOrders()) != 1 || mine.GetOrders()[0].GetDeliveryMethod() != tc.want {
			t.Errorf("%+v: %v %v", tc, mine, err)
		}
	}
}

func (f *fakeStore) ConfirmPaperPickup(ctx context.Context, id, studentID int64, by string, at time.Time) error {
	if r := f.row(id); r != nil && r.StudentMdmID == studentID && r.DeliveryMethod == "paper" && r.Status == pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY {
		return f.CertificateOrderMarkIssued(ctx, id, by, "", at)
	}
	return nil
}

func TestStudentPickup(t *testing.T) {
	s, store := newService(t)
	ready := pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY
	order := &models.CertificateOrder{StudentMdmID: studentID, Status: ready, DeliveryMethod: "paper"}
	if err := store.CertificateOrderCreate(context.Background(), order); err != nil {
		t.Fatal(err)
	}
	confirm := func(ctx context.Context) error {
		_, err := s.CertificateConfirmPickup(ctx, &pb.CertificateIssueRequest{Id: order.ID})
		return err
	}
	if code(confirm(context.Background())) != connect.CodeUnauthenticated || code(confirm(as("u-other"))) != connect.CodeNotFound || order.Status != ready {
		t.Fatal("unauthorized pickup")
	}
	for _, status := range []pb.CertificateOrderStatus{statusOrdered, statusCancelled, ready} {
		order.Status = status
		if status == ready {
			order.DeliveryMethod = "electronic"
		}
		if code(confirm(as("u-student"))) != connect.CodeFailedPrecondition || order.Status != status {
			t.Fatal("invalid pickup", status)
		}
	}
	order.DeliveryMethod = "paper"
	if err := confirm(as("u-student")); err != nil || order.Status != statusIssued || order.IssuedAt == nil {
		t.Fatal("pickup", err)
	}
	first := order.IssuedAt
	if err := confirm(as("u-student")); err != nil || first != order.IssuedAt {
		t.Fatal("duplicate pickup", err)
	}
}

func TestElectronicOrderRequiresSignature(t *testing.T) {
	s, store := newService(t)
	req := &pb.CertificateOrderRequest{UserId: studentID, ServiceId: serviceID, Copies: 1, DeliveryMethod: "electronic"}
	if _, err := s.CertificateOrder(as("u-meddean", post), req); code(err) != connect.CodeFailedPrecondition || len(store.rows) != 0 {
		t.Fatalf("unsigned direct issue: %v", err)
	}
	req.UserId = 0
	if _, err := s.CertificateOrder(as("u-student"), req); err != nil {
		t.Fatal(err)
	}
	order := store.rows[0]
	if _, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); err != nil || order.RegistryNumber == "" {
		t.Fatal("electronic preparation", err)
	}
	s.documents = nil
	if pdf, err := s.CertificatePrint(as("u-meddean", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); err != nil ||
		string(pdf.Content) != "%PDF-1.7" || pdf.Order.Status != statusReady {
		t.Fatalf("lost original PDF awaiting signature: %v %v", pdf, err)
	}
	if _, err := s.CertificatePrint(as("u-student", post), &pb.CertificatePrintRequest{Id: 1, VersionId: versionID}); code(err) != connect.CodePermissionDenied {
		t.Fatalf("unsigned PDF accessible to owner: %v", err)
	}
	if _, err := s.CertificateIssue(as("u-meddean", post), &pb.CertificateIssueRequest{Id: 1}); code(err) != connect.CodeFailedPrecondition || order.Status != pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY {
		t.Fatalf("unsigned issue: %v, status %v", err, order.Status)
	}
}
