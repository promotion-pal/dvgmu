package grpc_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"dvgmu/schedula"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

func TestCalendarMetadataFetch(t *testing.T) {
	open := testDatabase(t)
	ctx := t.Context()
	svc := service.New(storage.New(open(t)), time.UTC, nil)
	token := rand.Text()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, nil, nil, log),
		connect.WithInterceptors(grpc.Authenticate(token, nil, nil)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)
	serviceHeaders := map[string]string{"Authorization": "Bearer " + token}

	autumn := &pb.Term{Id: "autumn", Name: "Осенний семестр", DateFrom: "2026-09-01", DateTo: "2026-12-31"}
	spring := &pb.Term{Id: "spring", Name: "Весенний семестр", DateFrom: "2027-01-02", DateTo: "2027-06-30"}
	last := &pb.Holiday{Date: autumn.DateTo, Name: "Последний день семестра"}
	first := &pb.Holiday{Date: spring.DateFrom, Name: "Первый день семестра"}
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{spring, autumn},
		Holidays: []*pb.Holiday{first, last, {Date: "2027-02-23", Name: "Праздник"}},
	}); err != nil {
		t.Fatal(err)
	}

	for _, headers := range []map[string]string{nil, {"Authorization": "Bearer wrong", "X-Schedula-User": "admin"}} {
		if _, err := client.TermFetch(ctx, signed(&rpc.TermFetchRequest{}, headers)); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("TermFetch without a valid service token: %v", err)
		}
		query := &rpc.HolidayFetchRequest{DateFrom: last.Date, DateTo: first.Date}
		if _, err := client.HolidayFetch(ctx, signed(query, headers)); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("HolidayFetch without a valid service token: %v", err)
		}
	}

	for _, tc := range []struct {
		date string
		want []*pb.Term
	}{
		{"", []*pb.Term{autumn, spring}},
		{autumn.DateTo, []*pb.Term{autumn}},
		{spring.DateFrom, []*pb.Term{spring}},
		{"2027-01-01", nil},
	} {
		result, err := client.TermFetch(ctx, signed(&rpc.TermFetchRequest{Date: tc.date}, serviceHeaders))
		if err != nil || !proto.Equal(result.Msg, &rpc.TermFetchResponse{Terms: tc.want}) {
			t.Fatalf("TermFetch(%q): %v, %v", tc.date, result, err)
		}
	}
	if _, err := client.TermFetch(ctx, signed(&rpc.TermFetchRequest{Date: "2027-02-30"}, serviceHeaders)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("TermFetch with invalid date: %v", err)
	}

	for _, tc := range []struct {
		from, to string
		want     []*pb.Holiday
	}{
		{last.Date, first.Date, []*pb.Holiday{last, first}},
		{last.Date, last.Date, []*pb.Holiday{last}},
		{"2027-01-01", "2027-01-01", nil},
	} {
		query := &rpc.HolidayFetchRequest{DateFrom: tc.from, DateTo: tc.to}
		result, err := client.HolidayFetch(ctx, signed(query, serviceHeaders))
		if err != nil || !proto.Equal(result.Msg, &rpc.HolidayFetchResponse{Holidays: tc.want}) {
			t.Fatalf("HolidayFetch(%q, %q): %v, %v", tc.from, tc.to, result, err)
		}
	}
	for _, query := range []*rpc.HolidayFetchRequest{
		{DateFrom: first.Date, DateTo: last.Date},
		{DateTo: first.Date},
		{DateFrom: last.Date},
		{DateFrom: last.Date, DateTo: "2027-02-30"},
	} {
		if _, err := client.HolidayFetch(ctx, signed(query, serviceHeaders)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("HolidayFetch(%v) with invalid range: %v", query, err)
		}
	}
}

func TestScheduleCapabilitiesOnly(t *testing.T) {
	mdmMux := http.NewServeMux()
	mdmMux.Handle(mdmconnect.NewUserServiceHandler(testDirectory{}))
	directory := httptest.NewServer(mdmMux)
	t.Cleanup(directory.Close)
	users := mdmconnect.NewUserServiceClient(directory.Client(), directory.URL)
	svc := service.New(nil, time.UTC, nil)
	token := rand.Text()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, nil, log),
		connect.WithInterceptors(grpc.Authenticate(token, users, nil)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)

	for _, tt := range []struct {
		user string
		want *rpc.ScheduleFetchResponse
	}{
		{"student", &rpc.ScheduleFetchResponse{}},
		{"teacher", &rpc.ScheduleFetchResponse{CanRequestChange: true, CanOpenChangeQueue: true}},
		{"kafedra-reviewer", &rpc.ScheduleFetchResponse{CanOpenChangeQueue: true}},
		{"scheduler", &rpc.ScheduleFetchResponse{CanEdit: true, CanSearchSlots: true}},
	} {
		req := signed(&rpc.ScheduleFetchRequest{
			CapabilitiesOnly: true, Filter: &pb.ScheduleFilter{DateFrom: "invalid"}, IncludeDrafts: true, UpcomingMoves: true,
		}, map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": tt.user})
		result, err := client.ScheduleFetch(t.Context(), req)
		if err != nil || !proto.Equal(result.Msg, tt.want) {
			t.Fatalf("capabilities for %s: %v, %v", tt.user, result, err)
		}
	}
}

func TestScheduleLifecycle(t *testing.T) {
	open := testDatabase(t)
	db := open(t)
	ctx := t.Context()
	token := rand.Text()

	mdmMux := http.NewServeMux()
	var testingRevoked, studentFacetsUnavailable atomic.Bool
	mdm := testDirectory{testingRevoked: &testingRevoked, studentFacetsUnavailable: &studentFacetsUnavailable}
	mdmMux.Handle(mdmconnect.NewUserServiceHandler(mdm))
	mdmMux.Handle(mdmconnect.NewUserDirectoryServiceHandler(mdm))
	directory := httptest.NewServer(mdmMux)
	t.Cleanup(directory.Close)
	mdmClient := mdmconnect.NewUserServiceClient(directory.Client(), directory.URL)
	directoryClient := mdmconnect.NewUserDirectoryServiceClient(directory.Client(), directory.URL)
	start := func(db *gorm.DB) (serviceconnect.SchedulaServiceClient, func()) {
		log := slog.New(slog.NewTextHandler(io.Discard, nil))
		svc := service.New(storage.New(db), time.UTC, grpc.Students(directoryClient), "term")
		_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, mdmClient, directoryClient, log),
			connect.WithInterceptors(grpc.Authenticate(token, mdmClient, directoryClient)))
		server := httptest.NewServer(handler)
		t.Cleanup(server.Close)
		return serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL), server.Close
	}
	client, stop := start(db)

	admin := func() map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": "admin"}
	}
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	request := &rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
		Date: "2026-11-24", StartMinute: new(int32(540)), DurationMinutes: 90, RoomId: "a214",
		ExpectedAttendance: 20, Equipment: []string{"Проектор"},
	}}
	_, err := client.EventSave(ctx, connect.NewRequest(request))
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("unauthenticated save: %v", err)
	}
	_, err = client.EventSave(ctx, signed(request, map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": "student"}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student save: %v", err)
	}

	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Осенний семестр", DateFrom: "2026-09-01", DateTo: "2027-01-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Внутренние болезни"}},
		Sites:    []*pb.Site{{Id: "main", Name: "Главный корпус", Address: "Адрес"}},
		Rooms:    []*pb.Room{{Id: "a214", Site: &pb.Site{Id: "main"}, Name: "Аудитория 214", Capacity: 30, Equipment: []string{"Проектор"}, OpensAt: 480, ClosesAt: 1140}},
	}}, admin()))
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms: []*pb.Term{{Id: "overlap", Name: "Декабрь", DateFrom: "2026-12-01", DateTo: "2026-12-31"}},
	}}, admin()))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("overlapping term should be rejected as invalid input: %v", err)
	}

	workload := &rpc.WorkloadItem{
		Id:     "d8aa5dfe-d9f2-4e83-b141-2a9e2d6f38f8",
		TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LAB,
		Audiences: []*pb.Audience{{Group: "301", Subgroup: "А", Course: 3}, {Group: "402", Course: 4}},
		DateFrom:  "2026-11-01", DateTo: "2026-12-31", PlannedHours: 8, HoursPerClass: 2, DurationMinutes: 100,
	}
	fetchWorkload := &rpc.WorkloadFetchRequest{TermId: "term"}
	for _, reader := range []string{"student", "teacher"} {
		if _, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, as(reader))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s catalog access: %v", reader, err)
		}
		if _, err := client.WorkloadFetch(ctx, signed(fetchWorkload, as(reader))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could read department workload: %v", reader, err)
		}
		if _, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: workload}, as(reader))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could save workload: %v", reader, err)
		}
	}
	saveWorkload := func(item *rpc.WorkloadItem) (*connect.Response[rpc.WorkloadSaveResponse], error) {
		return client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: item}, as("scheduler")))
	}
	assignInstructor := func(t *testing.T, id, date string) int32 {
		t.Helper()
		return assignPlacedInstructor(t, client, as("scheduler"), id, date)
	}
	written, err := saveWorkload(workload)
	if err != nil || written.Msg.Item.GetId() == "" || written.Msg.Item.Revision != 1 {
		t.Fatalf("create workload: %v %v", written, err)
	}
	if repeated, err := saveWorkload(workload); err != nil || repeated.Msg.Item.GetId() != written.Msg.Item.Id || repeated.Msg.Item.Revision != 1 {
		t.Fatalf("retry workload creation: %v %v", repeated, err)
	}
	workload = written.Msg.Item
	workload.DurationMinutes = 90
	if updated, err := saveWorkload(workload); err != nil || updated.Msg.Item.GetRevision() != 2 {
		t.Fatalf("edit workload: %v %v", updated, err)
	}
	if _, err := saveWorkload(workload); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale workload edit: %v", err)
	}
	workload.Revision = 2
	workload.DateFrom = "2026-08-01"
	if _, err := saveWorkload(workload); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("workload outside term: %v", err)
	}

	for _, tc := range []struct {
		dateTo string
		week   int32
	}{{"2026-08-31", 0}, {"2026-09-02", 1}} {
		filter := &pb.ScheduleFilter{DateFrom: "2026-08-01", DateTo: tc.dateTo}
		internal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter}, admin()))
		if err != nil || internal.Msg.AcademicWeek != tc.week {
			t.Fatalf("academic week through %s: %v %v", tc.dateTo, internal, err)
		}
		external, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: filter},
			map[string]string{"Authorization": "Bearer " + token}))
		if err != nil || external.Msg.AcademicWeek != tc.week {
			t.Fatalf("public academic week through %s: %v %v", tc.dateTo, external, err)
		}
	}

	created, err := client.EventSave(ctx, signed(request, as("scheduler")))
	if err != nil {
		t.Fatal(err)
	}
	first := created.Msg.Events[0]
	manualSource, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: first.Id}, as("scheduler")))
	if err != nil || manualSource.Msg.Workload != nil {
		t.Fatalf("manually created lesson linked to a workload: %v, %v", manualSource, err)
	}
	if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: first.Id, Revision: first.Revision}, as("scheduler"))); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("draft created outside the workload register: %v", err)
	}
	filter := &pb.ScheduleFilter{DateFrom: "2026-11-24"}
	mayPublish := &rpc.EventPublishRequest{Id: first.Id, Revision: first.Revision}
	for _, user := range []string{"student", "teacher", "tester", "scheduler", "legacy-editor"} {
		if _, err := client.EventPublish(ctx, signed(mayPublish, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could publish a draft: %v", user, err)
		}
	}
	if _, err := client.EventSave(ctx, signed(request, as("tester"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("tester could create a draft: %v", err)
	}
	if _, err := client.EventSave(ctx, signed(request, as("publisher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("publisher could create a draft: %v", err)
	}
	if _, err := client.CompletenessFetch(ctx, signed(&rpc.CompletenessFetchRequest{TermId: "term"}, as("scheduler"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("draft editor could view completeness: %v", err)
	}
	for _, tc := range []struct {
		user                 string
		drafts               int
		edit, publish, slots bool
	}{{"tester", 0, false, false, true}, {"scheduler", 1, true, false, true}, {"publisher", 1, false, true, false}, {"legacy-editor", 0, false, false, false}} {
		result, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, IncludeDrafts: true}, as(tc.user)))
		if err != nil || len(result.Msg.Events) != tc.drafts || result.Msg.CanEdit != tc.edit ||
			result.Msg.CanPublish != tc.publish || result.Msg.CanSearchSlots != tc.slots {
			t.Fatalf("schedule rights for %s: %v %v", tc.user, result, err)
		}
	}
	public := func(client serviceconnect.SchedulaServiceClient) []*pb.PublicEvent {
		t.Helper()
		result, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: filter}, map[string]string{"Authorization": "Bearer " + token}))
		if err != nil {
			t.Fatal(err)
		}
		return result.Msg.Events
	}
	if found := public(client); len(found) != 0 {
		t.Fatalf("public schedule exposed draft: %v", found)
	}
	request.Id, request.Revision = first.Id, first.Revision
	request.Details.StartMinute = new(int32(555))
	edited, err := client.EventSave(ctx, signed(request, admin()))
	if err != nil || edited.Msg.Events[0].Details.GetStartMinute() != 555 {
		t.Fatalf("save edited time: %v %v", edited, err)
	}
	_, err = client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: first.Id, Revision: first.Revision}, admin()))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale publish: %v", err)
	}
	request.Id, request.Revision = "", 0
	request.Details.StartMinute = new(int32(600))
	overlap, err := client.EventSave(ctx, signed(request, admin()))
	if err != nil {
		t.Fatal(err)
	}
	first = edited.Msg.Events[0]
	blocked, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: first.Id, Revision: first.Revision}, admin()))
	if err != nil || len(blocked.Msg.Issues) != 3 {
		t.Fatalf("conflicting publication: %v %v", blocked, err)
	}
	request.Id, request.Revision = overlap.Msg.Events[0].Id, overlap.Msg.Events[0].Revision
	request.Details.StartMinute = new(int32(645))
	if _, err := client.EventSave(ctx, signed(request, admin())); err != nil {
		t.Fatal(err)
	}
	published, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: first.Id, Revision: first.Revision}, as("publisher")))
	if err != nil || len(published.Msg.Events) != 1 || len(published.Msg.Issues) != 0 {
		t.Fatalf("publish free event: %v %v", published, err)
	}
	first = published.Msg.Events[0]
	for _, user := range []string{"student", "teacher"} {
		mine, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, Personal: true, IncludeDrafts: true},
			map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}))
		if err != nil || mine.Msg.CanEdit || mine.Msg.CanRequestChange != (user == "teacher") || len(mine.Msg.Events) != 1 || mine.Msg.Events[0].Id != first.Id ||
			mine.Msg.Events[0].InstructorName != "Иванов Михаил" {
			t.Fatalf("personal schedule for %s: %v %v", user, mine, err)
		}
	}
	groupRequest := &rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: first.Details.Date, Group: "301"}, ByGroup: true, IncludeDrafts: true,
	}
	groupView, err := client.ScheduleFetch(ctx, signed(groupRequest, as("teacher-2")))
	if err != nil || len(groupView.Msg.Events) != 1 || groupView.Msg.Events[0].Id != first.Id ||
		!slices.Equal(groupView.Msg.GroupOptions, []string{"301"}) {
		t.Fatalf("group view should include the other teacher's published event and omit drafts: %v %v", groupView, err)
	}
	if _, err := client.ScheduleFetch(ctx, signed(groupRequest, map[string]string{"Authorization": "Bearer " + token})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("anonymous group view: %v", err)
	}
	if _, err := client.ScheduleFetch(ctx, signed(groupRequest, as("tester"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("group view without a student or teacher role: %v", err)
	}

	calendar := service.New(storage.New(db), time.UTC, nil)
	for _, reader := range []service.Actor{
		{Student: true, Groups: []string{"another-group"}},
		{Teacher: true, ID: "another-instructor"},
	} {
		view, err := calendar.Schedule(ctx, &rpc.ScheduleFetchRequest{
			Filter:        &pb.ScheduleFilter{DateFrom: first.Details.Date, Group: first.Details.Audiences[0].Group},
			IncludeDrafts: true, Personal: false,
		}, reader)
		if err != nil || len(view.Events) != 0 || len(view.Transfers) != 0 {
			t.Fatalf("requested group must not widen a reader's schedule: %v %v", view, err)
		}
	}

	free, err := client.SlotsFetch(ctx, signed(&rpc.SlotsFetchRequest{
		Details: request.Details, DateFrom: filter.DateFrom, DateTo: filter.DateFrom,
	}, admin()))
	if err != nil || len(free.Msg.Slots) == 0 {
		t.Fatalf("find available slots: %v %v", free, err)
	}
	for _, slot := range free.Msg.Slots {
		if slot.StartMinute < 735 && slot.StartMinute+slot.DurationMinutes > 555 {
			t.Fatalf("slot overlaps existing use: %v", slot)
		}
	}
	testingSlots := &rpc.SlotsFetchRequest{
		Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_EXAM,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
			DurationMinutes: 90, ExpectedAttendance: 20,
		},
		DateFrom: filter.DateFrom, DateTo: filter.DateFrom,
	}
	slots, err := client.SlotsFetch(ctx, signed(testingSlots, as("tester")))
	if err != nil || len(slots.Msg.Slots) == 0 {
		t.Fatalf("tester slot search: %v %v", slots, err)
	}
	for _, slot := range slots.Msg.Slots {
		if slot.StartMinute < 645 && slot.StartMinute+slot.DurationMinutes > 555 {
			t.Fatalf("tester slot overlaps the published event: %v", slot)
		}
	}
	testingSlots.ExcludeEventId = first.Id
	if _, err := client.SlotsFetch(ctx, signed(testingSlots, as("tester"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("tester could exclude an existing event: %v", err)
	}
	testingSlots.ExcludeEventId = ""
	if _, err := client.SlotsFetch(ctx, signed(testingSlots, as("classroom-editor"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("computer classroom permissions opened slot search: %v", err)
	}
	testingRevoked.Store(true)
	if _, err := client.SlotsFetch(ctx, signed(testingSlots, as("tester"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("tester retained access after revocation: %v", err)
	}
	testingRevoked.Store(false)
	report, err := client.CompletenessFetch(ctx, signed(&rpc.CompletenessFetchRequest{TermId: "term"}, admin()))
	if err != nil || len(report.Msg.Gaps) != 2 || report.Msg.Gaps[0].Audience.GetCourse() != 4 ||
		report.Msg.Gaps[1].Audience.GetGroup() != "402" {
		t.Fatalf("completeness report: %v %v", report, err)
	}

	_, err = client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
		EventId: first.Id, Revision: first.Revision, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Reason: "Причина",
		Date: first.Details.Date, StartMinute: first.Details.StartMinute,
	}, admin()))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("submitted a move without changes: %v", err)
	}

	reason := "Внутренняя причина"
	move := &rpc.ChangeCreateRequest{
		EventId: first.Id, Revision: first.Revision, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Reason: reason,
		Date: "2026-11-24", StartMinute: new(int32(720)),
	}
	for _, reader := range []string{"teacher-2", "student"} {
		if _, err := client.ChangeCreate(ctx, signed(move, as(reader))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s could request a change: %v", reader, err)
		}
	}
	change, err := client.ChangeCreate(ctx, signed(move, admin()))
	if err != nil || change.Msg.Change.GetId() == "" || len(change.Msg.Issues) != 0 {
		t.Fatalf("submit change: %v %v", change, err)
	}
	if items := public(client); len(items) != 1 || items[0].StartMinute != 555 {
		t.Fatalf("pending request changed public schedule: %v", items)
	}
	decision := &rpc.ChangeDecideRequest{Id: change.Msg.Change.Id, Approve: true}
	if _, err := client.ChangeDecide(ctx, signed(decision, as("publisher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("publisher could approve a change: %v", err)
	}
	if result, err := client.ChangeDecide(ctx, signed(decision, as("reviewer"))); err != nil || result.Msg.Change.GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED {
		t.Fatalf("approve change: %v %v", result, err)
	}
	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first.Id}, admin()))
	if err != nil || len(history.Msg.Changes) != 1 {
		t.Fatalf("read change history: %v %v", history, err)
	}
	entry := history.Msg.Changes[0]
	if entry.AuthorId != "admin" || entry.ReviewerId != "reviewer" || entry.SubmittedAt == "" || entry.DecidedAt == "" {
		t.Fatalf("incomplete change history: %v", entry)
	}

	stop()
	client, _ = start(open(t))
	register, err := client.WorkloadFetch(ctx, signed(fetchWorkload, as("scheduler")))
	if err != nil || len(register.Msg.Items) != 1 {
		t.Fatalf("load saved workload after restart: %v %v", register, err)
	}
	position := register.Msg.Items[0]
	if position.Id != workload.Id || position.Revision != 2 || position.PlannedHours != 8 || position.HoursPerClass != 2 ||
		position.DurationMinutes != 100 || position.DateFrom != "2026-11-01" || len(position.Audiences) != 2 || position.Audiences[0].Subgroup != "А" {
		t.Fatalf("incorrect workload after restart: %v", position)
	}
	if items := public(client); len(items) != 1 || items[0].Id != first.Id || items[0].StartMinute != 720 ||
		items[0].Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED || strings.Contains(items[0].String(), reason) {
		t.Fatalf("public schedule after restart: %v", items)
	}

	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
		Terms:    []*pb.Term{{Id: "next-term", Name: "Зимний семестр", DateFrom: "2027-02-01", DateTo: "2027-06-30"}},
		Holidays: []*pb.Holiday{{Date: filter.DateFrom, Name: "Праздник"}, {Date: "2027-02-23", Name: "Другой праздник"}},
	}}, admin()))
	if err != nil {
		t.Fatal(err)
	}
	if items := public(client); len(items) != 0 {
		t.Fatalf("public schedule exposed a holiday event: %v", items)
	}
	summary, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{SummaryOnly: true}, admin()))
	if err != nil || len(summary.Msg.GetCatalog().GetTerms()) != 2 || len(summary.Msg.GetCatalog().GetHolidays()) != 0 ||
		len(summary.Msg.GetCatalog().GetRooms()) == 0 || len(summary.Msg.GetInstructors()) == 0 || len(summary.Msg.GetStudentGroups()) == 0 {
		t.Fatalf("catalog summary: %v, %v", summary, err)
	}
	nextDay, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: "2026-11-25"},
	}, admin()))
	if err != nil || len(nextDay.Msg.Events) > 0 || len(nextDay.Msg.Transfers) != 1 ||
		nextDay.Msg.Transfers[0].Status != scheduleenum.EventStatus_EVENT_STATUS_TRANSFER {
		t.Fatalf("unresolved holiday transfer missing in the next period: %v %v", nextDay, err)
	}
	t.Run("delete holiday in the selected term", func(t *testing.T) {
		remove := &rpc.HolidayDeleteRequest{TermId: "term", Date: filter.DateFrom}
		if _, err := client.HolidayDelete(ctx, signed(remove, as("scheduler"))); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("deletion without catalog permission: %v", err)
		}
		other := &rpc.HolidayDeleteRequest{TermId: "next-term", Date: remove.Date}
		if _, err := client.HolidayDelete(ctx, signed(other, admin())); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("deletion from the wrong term: %v", err)
		}
		if items := public(client); len(items) != 0 {
			t.Fatalf("rejected deletion restored holiday event: %v", items)
		}
		for range 2 {
			if _, err := client.HolidayDelete(ctx, signed(remove, admin())); err != nil {
				t.Fatal(err)
			}
		}
		catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		if holidays := catalog.Msg.GetCatalog().GetHolidays(); len(holidays) != 1 || holidays[0].Date != "2027-02-23" {
			t.Fatalf("catalog holidays after deletion: %v", holidays)
		}
		if items := public(client); len(items) != 1 || items[0].Id != first.Id {
			t.Fatalf("holiday event was not restored to the public calendar: %v", items)
		}
	})

	request.Id, request.Revision = "", 0
	request.Details.Date = "2026-12-01"
	request.Details.StartMinute = new(int32(540))
	request.Series = &pb.Series{Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY, DateTo: "2026-12-08",
		Slots: []*pb.WeeklySlot{{Weekday: 2, StartMinute: 540, DurationMinutes: 90}},
	}
	series, err := client.EventSave(ctx, signed(request, admin()))
	if err != nil || len(series.Msg.Events) != 2 {
		t.Fatalf("save series: %v %v", series, err)
	}
	booking := &pb.Booking{Id: "booking", RoomId: "a214", Date: "2026-12-08", StartMinute: 555, DurationMinutes: 60, Title: "Бронь"}
	setBooking := func() {
		t.Helper()
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Bookings: []*pb.Booking{booking}}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
	}
	setBooking()
	batch := &rpc.EventPublishRequest{Id: series.Msg.Events[0].Id, Revision: 1, Series: true}
	seriesBlocked, err := client.EventPublish(ctx, signed(batch, admin()))
	if err != nil || len(seriesBlocked.Msg.Events) != 0 || len(seriesBlocked.Msg.Issues) != 1 ||
		seriesBlocked.Msg.Issues[0].ConflictingEvent.GetId() != booking.Id {
		t.Fatalf("booking on the second date should block the entire series: %v %v", seriesBlocked, err)
	}
	booking.Cancelled = true
	setBooking()
	seriesPublished, err := client.EventPublish(ctx, signed(batch, admin()))
	if err != nil || len(seriesPublished.Msg.Events) != 2 || len(seriesPublished.Msg.Issues) != 0 ||
		seriesPublished.Msg.Events[0].Revision != 2 || seriesPublished.Msg.Events[1].Revision != 2 {
		t.Fatalf("publish both dates after cancelling the booking: %v %v", seriesPublished, err)
	}

	request.Id, request.Revision, request.Series = "", 0, nil
	request.Details.Date = "2026-12-03"
	request.Details.Audiences = []*pb.Audience{{Group: "301", Subgroup: "2", Course: 3}}
	subgroupDraft, err := client.EventSave(ctx, signed(request, admin()))
	if err != nil || len(subgroupDraft.Msg.Events) != 1 {
		t.Fatalf("create subgroup draft: %v %v", subgroupDraft, err)
	}
	subgroupEvent := subgroupDraft.Msg.Events[0]
	subgroupPublished, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: subgroupEvent.Id, Revision: subgroupEvent.Revision}, admin()))
	if err != nil || len(subgroupPublished.Msg.Events) != 1 {
		t.Fatalf("publish subgroup event: %v %v", subgroupPublished, err)
	}
	subgroupFilter := &pb.ScheduleFilter{DateFrom: "2026-12-03", Group: "301", Subgroup: "2"}
	studentView, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: subgroupFilter}, as("student")))
	if err != nil || len(studentView.Msg.Events) != 0 {
		t.Fatalf("student could access an unassigned subgroup through the group filter: %v %v", studentView, err)
	}
	testerView, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: subgroupFilter}, as("tester")))
	if err != nil || len(testerView.Msg.Events) != 1 {
		t.Fatalf("tester could not see subgroup occupancy: %v %v", testerView, err)
	}

	request.Details.Date = "2026-12-04"
	request.Details.Audiences = []*pb.Audience{{Group: "402", Course: 4}}
	secondGroup, err := client.EventSave(ctx, signed(request, admin()))
	if err != nil || len(secondGroup.Msg.Events) != 1 {
		t.Fatalf("create event for the second enrollment: %v %v", secondGroup, err)
	}
	second := secondGroup.Msg.Events[0]
	secondPublished, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: second.Id, Revision: second.Revision}, admin()))
	if err != nil || len(secondPublished.Msg.Events) != 1 {
		t.Fatalf("publish event for the second enrollment: %v %v", secondPublished, err)
	}
	personal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-04"}, Personal: true,
	}, as("student")))
	if err != nil || len(personal.Msg.Events) != 2 ||
		personal.Msg.Events[0].Id != seriesPublished.Msg.Events[0].Id || personal.Msg.Events[1].Id != second.Id {
		t.Fatalf("personal schedule should include both active groups and exclude the unassigned subgroup: %v %v", personal, err)
	}
	groupRequest.Filter = &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-04"}
	groups, err := client.ScheduleFetch(ctx, signed(groupRequest, as("student-2")))
	if err != nil || !slices.Equal(groups.Msg.GroupOptions, []string{"301", "402"}) || len(groups.Msg.Events) != 0 ||
		len(groups.Msg.Transfers) != 0 || len(groups.Msg.Periods) != 0 {
		t.Fatalf("group view without a selection should only return group options: %v %v", groups, err)
	}
	groupRequest.Filter.Course = 4
	courseView, err := client.ScheduleFetch(ctx, signed(groupRequest, as("student-2")))
	if err != nil || len(courseView.Msg.Events) != 1 || courseView.Msg.Events[0].Id != second.Id {
		t.Fatalf("course selection must return the published fourth-course event: %v %v", courseView, err)
	}
	groupRequest.Filter.Course = 0
	groupRequest.Filter.Group = "402"
	groupView, err = client.ScheduleFetch(ctx, signed(groupRequest, as("student-2")))
	if err != nil || len(groupView.Msg.Events) != 1 || groupView.Msg.Events[0].Id != second.Id {
		t.Fatalf("student could not see the selected group's published schedule: %v %v", groupView, err)
	}
	t.Run("multiple calendar groups and subgroups", func(t *testing.T) {
		options := groups.Msg.SubgroupOptions
		if len(options) != 1 || options[0].Group != "301" || options[0].Subgroup != "2" {
			t.Fatalf("subgroup options should retain group ownership: %v", options)
		}
		filter := &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-04",
			Audiences: []*pb.Audience{{Group: "301", Subgroup: "2"}, {Group: "301", Subgroup: "1"}, {Group: "402"}},
		}
		for _, role := range []string{"student-2", "scheduler"} {
			request := &rpc.ScheduleFetchRequest{Filter: filter, ByGroup: role == "student-2", IncludeDrafts: true}
			result, err := client.ScheduleFetch(ctx, signed(request, as(role)))
			if err != nil || len(result.Msg.Events) != 2 || result.Msg.Events[0].Id != subgroupEvent.Id || result.Msg.Events[1].Id != second.Id {
				t.Fatalf("%s multi-selection did not match the selected pairs: %v %v", role, result, err)
			}
		}
		personal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter}, as("student")))
		if err != nil || len(personal.Msg.Events) != 1 || personal.Msg.Events[0].Id != second.Id {
			t.Fatalf("multi-selection bypassed personal scope: %v %v", personal, err)
		}
		if _, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: filter}, admin())); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("public schedule accepted private audience filters: %v", err)
		}
		filter.Audiences = append(filter.Audiences, &pb.Audience{Group: "301"})
		result, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, ByGroup: true}, as("student-2")))
		if err != nil || len(result.Msg.Events) != 3 || result.Msg.Events[0].Id != seriesPublished.Msg.Events[0].Id ||
			result.Msg.Events[1].Id != subgroupEvent.Id || result.Msg.Events[2].Id != second.Id {
			t.Fatalf("matching more than one selected audience duplicated or omitted an event: %v %v", result, err)
		}
	})

	t.Run("personal timetable for two subgroups", func(t *testing.T) {
		assignment := &rpc.SubgroupAssignment{RecordBook: "1024001", Group: "301", Subgroup: "1", DateFrom: "2026-12-01", DateTo: "2026-12-02"}
		save := func(user string) error {
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: assignment}, as(user)))
			return err
		}
		for _, user := range []string{"student", "teacher"} {
			if err := save(user); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s assigned a subgroup: %v", user, err)
			}
		}
		if err := save("admin"); err != nil {
			t.Fatal(err)
		}
		assignment.Subgroup, assignment.DateFrom, assignment.DateTo = "2", "2026-12-02", "2026-12-04"
		if err := save("admin"); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("overlap on the last day: %v", err)
		}
		assignment.DateFrom = "2026-12-03"
		if err := save("admin"); err != nil {
			t.Fatal(err)
		}
		assignment.RecordBook, assignment.Subgroup, assignment.DateFrom = "1024002", "1", "2026-12-01"
		if err := save("admin"); err != nil {
			t.Fatal(err)
		}

		for _, editor := range []string{"scheduler", "admin"} {
			catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, as(editor)))
			if err != nil {
				t.Fatal(err)
			}
			groups := catalog.Msg.StudentGroups
			if len(groups) != 2 || groups[0].Group != "301" || !slices.Equal(groups[0].Courses, []int32{3}) ||
				!slices.Equal(groups[0].Subgroups, []string{"1", "2"}) || groups[1].Group != "402" ||
				!slices.Equal(groups[1].Courses, []int32{4}) || len(groups[1].Subgroups) != 0 {
				t.Fatalf("%s group options: %v", editor, groups)
			}
		}
		catalog, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, as("publisher")))
		if err != nil || len(catalog.Msg.StudentGroups) != 0 {
			t.Fatalf("publisher group options: %v %v", catalog, err)
		}

		request.Details.Audiences = []*pb.Audience{{Group: "301", Subgroup: "1", Course: 3}}
		request.Details.StartMinute = new(int32(720))
		practice := func(day string) string {
			t.Helper()
			request.Details.Date = day
			res, err := client.EventSave(ctx, signed(request, admin()))
			if err != nil || len(res.Msg.Events) != 1 {
				t.Fatalf("create practice: %v, %v", res, err)
			}
			e := res.Msg.Events[0]
			pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: e.Id, Revision: e.Revision}, admin()))
			if err != nil || len(pub.Msg.Events) != 1 {
				t.Fatalf("publish practice: %v, %v", pub, err)
			}
			return e.Id
		}
		oldPractice, nextPractice := practice("2026-12-02"), practice("2026-12-03")
		common := seriesPublished.Msg.Events[0].Id
		for _, tc := range []struct {
			user string
			want []string
		}{
			{"student", []string{common, oldPractice, subgroupEvent.Id}},
			{"student-2", []string{common, oldPractice, nextPractice}},
		} {
			view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
				Filter: &pb.ScheduleFilter{DateFrom: "2026-12-01", DateTo: "2026-12-03"}, IncludeDrafts: true,
			}, as(tc.user)))
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, e := range view.Msg.Events {
				got = append(got, e.Id)
			}
			if !slices.Equal(got, tc.want) {
				t.Errorf("%s: got %v, want %v", tc.user, got, tc.want)
			}
		}
	})

	t.Run("travel norms through Connect", func(t *testing.T) {
		otherSite := &pb.Site{Id: "second-building", Name: "Второй корпус", Address: "Другой адрес"}
		_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
			Sites: []*pb.Site{otherSite},
			Rooms: []*pb.Room{{Id: "b10", Site: otherSite, Name: "Аудитория 10", Capacity: 30, OpensAt: 480, ClosesAt: 1140}},
		}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		for _, tc := range []struct {
			day       string
			norm      *int32
			issue     scheduleenum.IssueType
			published bool
		}{
			{"2026-12-10", nil, scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING, true},
			{"2026-12-11", new(int32(0)), scheduleenum.IssueType_ISSUE_TYPE_UNSPECIFIED, true},
			{"2026-12-12", new(int32(20)), scheduleenum.IssueType_ISSUE_TYPE_TRAVEL, false},
		} {
			if tc.norm != nil {
				_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
					TravelTimes: []*pb.TravelTime{{FromSiteId: "main", ToSiteId: otherSite.Id, Minutes: *tc.norm}},
				}}, admin()))
				if err != nil {
					t.Fatal(err)
				}
			}
			draft := func(room string, start int32) *pb.Event {
				t.Helper()
				response, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
					TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
					Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
					Date: tc.day, StartMinute: &start, DurationMinutes: 60, RoomId: room,
				}}, admin()))
				if err != nil || len(response.Msg.Events) != 1 {
					t.Fatalf("create draft on %s: %v %v", tc.day, response, err)
				}
				return response.Msg.Events[0]
			}
			first := draft("a214", 540)
			publish := func(event *pb.Event) *rpc.EventPublishResponse {
				t.Helper()
				response, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision}, admin()))
				if err != nil {
					t.Fatal(err)
				}
				return response.Msg
			}
			if result := publish(first); len(result.Events) != 1 || len(result.Issues) != 0 {
				t.Fatalf("publish first event on %s: %v", tc.day, result)
			}
			second := draft("b10", 610)
			assertIssue := func(issues []*pb.Issue) {
				t.Helper()
				if tc.issue == scheduleenum.IssueType_ISSUE_TYPE_UNSPECIFIED {
					if len(issues) != 0 {
						t.Fatalf("unexpected issue for zero minutes: %v", issues)
					}
				} else if len(issues) != 1 || issues[0].Type != tc.issue || issues[0].ConflictingEvent.GetId() != first.Id {
					t.Fatalf("wrong issue on %s: %v", tc.day, issues)
				}
			}
			checked, err := client.EventCheckFetch(ctx, signed(&rpc.EventCheckFetchRequest{Id: second.Id}, admin()))
			if err != nil {
				t.Fatal(err)
			}
			assertIssue(checked.Msg.Issues)
			result := publish(second)
			assertIssue(result.Issues)
			if (len(result.Events) == 1) != tc.published {
				t.Fatalf("unexpected publication result on %s: %v", tc.day, result)
			}
		}
	})
	t.Run("academic workload lengths and room availability", func(t *testing.T) {
		durations := []int32{45, 100, 145, 185, 255}
		row := &rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2026-12-15", DateTo: "2026-12-15", PlannedHours: 10,
		}
		for index, duration := range durations {
			row.HoursPerClass = int32(index + 1)
			saved, err := saveWorkload(row)
			if err != nil || saved.Msg.Item.DurationMinutes != duration {
				t.Fatalf("%d hours: %v, %v", index+1, saved, err)
			}
			row = saved.Msg.Item
			day := &rpc.WorkloadDay{WorkloadId: row.Id, Revision: row.Revision, Date: row.DateFrom}
			grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: day}, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			var starts []int32
			for _, cell := range grid.Msg.Cells {
				if cell.RoomId == "a214" {
					starts = append(starts, cell.StartMinute)
				}
			}
			var want []int32
			for start := int32(510); start+duration <= 1140; start += 60 {
				want = append(want, start)
			}
			if !slices.Equal(starts, want) {
				t.Fatalf("%d hours: room starts %v, want %v", row.HoursPerClass, starts, want)
			}
			placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
				Day: day, RoomId: "a214", StartMinute: 510, RequestId: fmt.Sprintf("553cecac-2186-448c-9200-%012d", index),
			}, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			for _, offset := range []int32{duration - 1, duration} {
				next, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{
					Day: day, RoomId: "a214", StartMinute: 510 + offset,
				}, as("scheduler")))
				if err != nil || len(next.Msg.Dates) != 1 || (len(next.Msg.Dates[0].Blockers) > 0) != (offset < duration) {
					t.Fatalf("%d academic hours at offset %d: %v, %v", row.HoursPerClass, offset, next, err)
				}
			}
			if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{
				EventId: placed.Msg.EventId, Revision: 1,
			}, as("scheduler"))); err != nil {
				t.Fatal(err)
			}
		}
		row.HoursPerClass = 6
		if _, err := saveWorkload(row); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accepted six-hour norm: %v", err)
		}
	})

	t.Run("place one class from workload", func(t *testing.T) {
		work, err := saveWorkload(&rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2026-12-21", DateTo: "2026-12-25",
			DurationMinutes: 90, PlannedHours: 100, HoursPerClass: 2,
		})
		if err != nil {
			t.Fatal(err)
		}
		item := work.Msg.Item
		day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision, Date: "2026-12-21"}
		gridReq := &rpc.WorkloadGridFetchRequest{Day: day}
		place := &rpc.WorkloadPlaceRequest{
			Day: day, RoomId: "a214", StartMinute: 510, RequestId: "b35ee517-ea8a-4cfb-8821-356d219ec49a",
		}
		for _, user := range []string{"teacher", "student"} {
			if _, err := client.WorkloadGridFetch(ctx, signed(gridReq, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s grid access: %v", user, err)
			}
			if _, err := client.WorkloadPlace(ctx, signed(place, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s placement access: %v", user, err)
			}
		}
		cell := func() *rpc.WorkloadCell {
			t.Helper()
			res, err := client.WorkloadGridFetch(ctx, signed(gridReq, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			for _, c := range res.Msg.Cells {
				if c.RoomId == place.RoomId && c.StartMinute == place.StartMinute {
					return c
				}
			}
			t.Fatal("room and time missing from grid")
			return nil
		}
		if c := cell(); len(c.Blockers) != 0 {
			t.Fatalf("free slot blocked: %v", c)
		}
		put := func() (*connect.Response[rpc.WorkloadPlaceResponse], error) {
			return client.WorkloadPlace(ctx, signed(place, as("scheduler")))
		}
		created, err := put()
		if err != nil || created.Msg.EventId == "" {
			t.Fatalf("place workload: %v, %v", created, err)
		}
		id := created.Msg.EventId
		if replay, err := put(); err != nil || replay.Msg.EventId != id {
			t.Fatalf("repeat confirmation: %v, %v", replay, err)
		}
		t.Run("placement with unavailable student counts", func(t *testing.T) {
			studentFacetsUnavailable.Store(true)
			t.Cleanup(func() { studentFacetsUnavailable.Store(false) })
			if replay, err := put(); err != nil || replay.Msg.EventId != id {
				t.Fatalf("repeat confirmation during MDM outage: %v, %v", replay, err)
			}
			if _, err := client.WorkloadGridFetch(ctx, signed(gridReq, as("scheduler"))); connect.CodeOf(err) != connect.CodeUnavailable {
				t.Fatalf("automatic attendance during MDM outage: %v", err)
			}
			manual := proto.CloneOf(gridReq)
			manual.Day.ExpectedAttendance = 20
			grid, err := client.WorkloadGridFetch(ctx, signed(manual, as("scheduler")))
			if err != nil || grid.Msg.ExpectedAttendance != 20 {
				t.Fatalf("manual attendance during MDM outage: %v, %v", grid, err)
			}
		})
		place.StartMinute = 570 // The second academic start overlaps the first lesson.
		blocked := cell()
		for _, reason := range []string{"Площадка уже занята", "Группа или подгруппа уже занята"} {
			if !slices.Contains(blocked.Blockers, reason+" — Внутренние болезни · группа 301 · 08:30–10:10") {
				t.Fatalf("occupied slot missing conflict details: %v", blocked)
			}
		}
		place.StartMinute = 510
		place.RequestId = "697c3889-3894-46af-a02d-a2d7df31c73a"
		if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("concurrent choice of occupied cell: %v", err)
		}
		balance := func(drafts, published int32) {
			t.Helper()
			res, err := client.WorkloadFetch(ctx, signed(fetchWorkload, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			for _, row := range res.Msg.Items {
				if row.Id == item.Id && row.DraftHours == drafts && row.PublishedHours == published &&
					row.PlannedHours-row.DraftHours-row.PublishedHours == item.PlannedHours-drafts-published {
					return
				}
			}
			t.Fatalf("incorrect workload balance: %v", res.Msg.Items)
		}
		balance(2, 0)
		changedGroup := proto.CloneOf(item)
		changedGroup.Audiences[0].Group = "402"
		if _, err := saveWorkload(changedGroup); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("changed group with placed draft: %v", err)
		}
		balance(2, 0)
		f := &rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: day.Date}, IncludeDrafts: true}
		for _, user := range []string{"student", "teacher", "scheduler"} {
			view, err := client.ScheduleFetch(ctx, signed(f, as(user)))
			if err != nil {
				t.Fatal(err)
			}
			found := slices.ContainsFunc(view.Msg.Events, func(e *pb.Event) bool { return e.Id == id })
			if found != (user == "scheduler") {
				t.Fatalf("draft visibility for %s: %v", user, view.Msg.Events)
			}
		}
		unassigned, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: 1}, admin()))
		if err != nil || len(unassigned.Msg.Events) != 0 || !slices.ContainsFunc(unassigned.Msg.Issues, func(issue *pb.Issue) bool {
			return issue.Message == "Не назначен преподаватель или наставник"
		}) {
			t.Fatalf("publication without an event instructor: %v, %v", unassigned, err)
		}
		revision := assignInstructor(t, id, day.Date)
		pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, admin()))
		if err != nil || len(pub.Msg.Events) != 1 {
			t.Fatalf("publish placement: %v, %v", pub, err)
		}
		balance(0, 2)
		changedType := proto.CloneOf(item)
		changedType.Type = scheduleenum.EventType_EVENT_TYPE_LAB
		if _, err := saveWorkload(changedType); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("changed type with published hours: %v", err)
		}
		balance(0, 2)
		for _, user := range []string{"student", "teacher"} {
			view, err := client.ScheduleFetch(ctx, signed(f, as(user)))
			if err != nil || !slices.ContainsFunc(view.Msg.Events, func(e *pb.Event) bool { return e.Id == id }) {
				t.Fatalf("published placement missing for %s: %v, %v", user, view, err)
			}
		}

		// Two schedulers confirm the last pair at different times from the same preview.
		item.PlannedHours = 4
		saved, err := saveWorkload(item)
		if err != nil {
			t.Fatal(err)
		}
		day.Revision = saved.Msg.Item.Revision
		race := func(starts [2]int32, keys [2]string) {
			t.Helper()
			results := make(chan error, 2)
			for i, user := range []string{"scheduler", "scheduler-2"} {
				go func() {
					_, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
						Day: day, RoomId: "a214", StartMinute: starts[i], RequestId: keys[i],
					}, as(user)))
					results <- err
				}()
			}
			var success, rejected int
			for range 2 {
				err := <-results
				switch {
				case err == nil:
					success++
				case connect.CodeOf(err) == connect.CodeFailedPrecondition:
					rejected++
				default:
					t.Fatalf("unexpected concurrent confirmation error: %v", err)
				}
			}
			if success != 1 || rejected != 1 {
				t.Fatalf("concurrent placements: %d saved, %d rejected", success, rejected)
			}
		}
		race([2]int32{720, 840}, [2]string{"3518c0ae-2165-44de-9851-14414eb45aa6", "d7baf222-7161-45f6-b87d-7fddaea720bc"})
		grid, err := client.WorkloadGridFetch(ctx, signed(gridReq, as("scheduler")))
		if err != nil || len(grid.Msg.Drafts) != 1 || grid.Msg.Drafts[0].Details.Date != day.Date {
			t.Fatalf("expected the remaining editable draft in the grid: %v, %v", grid, err)
		}
		draft := grid.Msg.Drafts[0]
		draft.Details.DurationMinutes--
		if _, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{
			Id: draft.Id, Revision: draft.Revision, Details: draft.Details,
		}, as("scheduler"))); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("changed duration of a placed class outside the register: %v", err)
		}
		_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
			Holidays: []*pb.Holiday{{Date: day.Date, Name: "Новый выходной"}},
		}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, as("publisher")))
		if err != nil || len(publication.Msg.Events) != 0 || !slices.ContainsFunc(publication.Msg.Issues, func(issue *pb.Issue) bool {
			return issue.Type == scheduleenum.IssueType_ISSUE_TYPE_HOLIDAY
		}) {
			t.Fatalf("holiday added after placement: %v, %v", publication, err)
		}
		balance(2, 2)

		item.PlannedHours, item.Revision = 10, day.Revision
		saved, err = saveWorkload(item)
		if err != nil {
			t.Fatal(err)
		}
		day.Revision, day.Date = saved.Msg.Item.Revision, "2026-12-22"
		race([2]int32{540, 540}, [2]string{"3eec879a-cb2d-4618-a9a4-6682de1fb1b1", "56b28577-ca5f-465e-968c-34a8eb04d541"})
		balance(4, 2)
	})

	t.Run("partial workload series", func(t *testing.T) {
		work, err := saveWorkload(&rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: "2027-01-01", DateTo: "2027-01-31",
			DurationMinutes: 90, PlannedHours: 8, HoursPerClass: 2,
		})
		if err != nil {
			t.Fatal(err)
		}
		day := &rpc.WorkloadDay{WorkloadId: work.Msg.Item.Id, Revision: 1, Date: "2027-01-01", Repeat: &rpc.WorkloadRepeat{
			DateTo: "2027-01-25", Weekday: 1, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY,
		}}
		grid := &rpc.WorkloadGridFetchRequest{Day: day, RoomId: "a214", StartMinute: 540}
		preview := func() []*rpc.WorkloadDate {
			t.Helper()
			res, err := client.WorkloadGridFetch(ctx, signed(grid, as("scheduler")))
			if err != nil || res.Msg.DateCount != 4 {
				t.Fatalf("preview: %v, %v", res, err)
			}
			return res.Msg.Dates
		}
		before := preview()
		var all []string
		for _, entry := range before {
			if len(entry.Blockers) > 0 {
				t.Fatalf("unexpected conflict: %v", entry)
			}
			all = append(all, entry.Date)
		}
		if !slices.Equal(all, []string{"2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"}) {
			t.Fatal(all)
		}
		// A booking is added after the preview, on the third of four Mondays.
		booking := &pb.Booking{Id: "series-conflict", RoomId: grid.RoomId, Date: all[2], StartMinute: 555, DurationMinutes: 30, Title: "Бронь"}
		_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Bookings: []*pb.Booking{booking}}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		req := &rpc.WorkloadPlaceRequest{Day: day, RoomId: grid.RoomId, StartMinute: grid.StartMinute,
			RequestId: "395b1034-92ea-40c9-b20c-c1f2a3956c96", SelectedDates: all}
		put := func() (*connect.Response[rpc.WorkloadPlaceResponse], error) {
			return client.WorkloadPlace(ctx, signed(req, as("scheduler")))
		}
		if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), all[2]) {
			t.Fatalf("stale preview should reject the entire selection with its conflicting date: %v", err)
		}
		var free []string
		for _, entry := range preview() {
			if entry.Date == all[2] && !slices.Contains(entry.Blockers, "На это время есть бронь — Бронь · 09:15–09:45") {
				t.Fatalf("booking missing from its series date: %v", entry)
			}
			if len(entry.Blockers) == 0 {
				free = append(free, entry.Date)
			}
		}
		if !slices.Equal(free, []string{all[0], all[1], all[3]}) {
			t.Fatalf("wrong available dates after rollback: %v", free)
		}
		for _, bad := range [][]string{nil, {free[0], free[0]}, {"2027-01-05"}} {
			req.SelectedDates = bad
			if _, err := put(); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("invalid selection accepted: %v, %v", bad, err)
			}
		}
		req.SelectedDates = free
		response, err := put()
		if err != nil || len(response.Msg.EventIds) != 3 {
			t.Fatalf("save three free dates: %v, %v", response, err)
		}
		req.SelectedDates = []string{free[2], free[0], free[1]}
		if replay, err := put(); err != nil || !slices.Equal(replay.Msg.EventIds, response.Msg.EventIds) {
			t.Fatalf("retry changed the created drafts: %v, %v", replay, err)
		}
		assertBalance := func(drafts, published int32) {
			t.Helper()
			res, err := client.WorkloadFetch(ctx, signed(fetchWorkload, as("scheduler")))
			if err != nil || !slices.ContainsFunc(res.Msg.Items, func(row *rpc.WorkloadItem) bool {
				return row.Id == day.WorkloadId && row.PlannedHours == work.Msg.Item.PlannedHours && row.DraftHours == drafts && row.PublishedHours == published
			}) {
				t.Fatalf("unexpected workload totals: %v, %v", res, err)
			}
		}
		assertBalance(6, 0)
		removedID := response.Msg.EventIds[1]
		unplace := func(id string, revision int32, user string) error {
			_, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: id, Revision: revision}, as(user)))
			return err
		}
		dateRange := &pb.ScheduleFilter{DateFrom: all[0], DateTo: all[3]}
		beforeRemoval, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: dateRange, IncludeDrafts: true}, as("scheduler")))
		if err != nil || !slices.Contains(beforeRemoval.Msg.WorkloadDraftIds, removedID) {
			t.Fatalf("placed draft missing from card actions: %v, %v", beforeRemoval, err)
		}
		for _, user := range []string{"student", "teacher"} {
			if err := unplace(removedID, 1, user); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s could unplace a draft: %v", user, err)
			}
			view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: dateRange, IncludeDrafts: true}, as(user)))
			if err != nil || len(view.Msg.WorkloadDraftIds) != 0 || len(view.Msg.Events) != 0 {
				t.Fatalf("%s received drafts: %v, %v", user, view, err)
			}
		}
		if err := unplace(removedID, 2, "scheduler"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("wrong revision: %v", err)
		}
		for range 2 {
			if err := unplace(removedID, 1, "scheduler"); err != nil {
				t.Fatal(err)
			}
			assertBalance(4, 0)
		}
		if replay, err := put(); err != nil || !slices.Equal(replay.Msg.EventIds, response.Msg.EventIds) {
			t.Fatalf("placement retry after removal: %v, %v", replay, err)
		}
		assertBalance(4, 0)
		for _, entry := range preview() {
			if (len(entry.Blockers) == 0) != (entry.Date == free[1]) {
				t.Fatalf("only the removed instance should free its slot: %v", entry)
			}
		}
		replacement, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day:    &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: free[1]},
			RoomId: grid.RoomId, StartMinute: 720, RequestId: "87e49152-ce6a-4dba-ba30-bf1b4460f06e",
		}, as("scheduler")))
		if err != nil || replacement.Msg.EventId == removedID {
			t.Fatalf("new placement: %v, %v", replacement, err)
		}
		assertBalance(6, 0)
		req.RequestId = "d882db50-436d-45f3-8db7-e8eb35393230"
		req.StartMinute = 720
		if _, err := put(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted a series beyond remaining hours: %v", err)
		}
		req.Day = &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: all[2]}
		req.SelectedDates = nil
		fourth, err := put()
		if err != nil {
			t.Fatal(err)
		}
		assertBalance(8, 0)
		seriesRevision := assignInstructor(t, response.Msg.EventId, free[0])
		assignInstructor(t, response.Msg.EventIds[2], free[2])
		fourthRevision := assignInstructor(t, fourth.Msg.EventId, all[2])
		replacementRevision := assignInstructor(t, replacement.Msg.EventId, free[1])
		publishedRevisions := make(map[string]int32)
		for _, publication := range []*rpc.EventPublishRequest{
			{Id: response.Msg.EventId, Revision: seriesRevision, Series: true},
			{Id: fourth.Msg.EventId, Revision: fourthRevision},
			{Id: replacement.Msg.EventId, Revision: replacementRevision},
		} {
			res, err := client.EventPublish(ctx, signed(publication, admin()))
			if err != nil || len(res.Msg.Events) == 0 {
				t.Fatalf("publication: %v, %v", res, err)
			}
			for _, event := range res.Msg.Events {
				publishedRevisions[event.Id] = event.Revision
			}
		}
		assertBalance(0, 8)
		if err := unplace(replacement.Msg.EventId, replacementRevision+1, "scheduler"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("published lesson removal: %v", err)
		}
		// Move one published occurrence of the original series, with no approval request.
		move := &rpc.EventMoveRequest{EventId: response.Msg.EventIds[0], Revision: seriesRevision + 1, Date: free[2],
			StartMinute: new(int32(540)), RoomId: grid.RoomId, Reason: "Смена аудитории"}
		for _, user := range []string{"student", "teacher", "scheduler", "reviewer"} {
			if _, err := client.EventMove(ctx, signed(move, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("%s could move a publication: %v", user, err)
			}
		}
		blocked, err := client.EventMove(ctx, signed(move, as("publisher")))
		if err != nil || blocked.Msg.Event != nil || len(blocked.Msg.Issues) == 0 {
			t.Fatalf("overlapping series instance: %v, %v", blocked, err)
		}
		for _, kind := range []scheduleenum.IssueType{scheduleenum.IssueType_ISSUE_TYPE_ROOM, scheduleenum.IssueType_ISSUE_TYPE_INSTRUCTOR, scheduleenum.IssueType_ISSUE_TYPE_GROUP} {
			if !slices.ContainsFunc(blocked.Msg.Issues, func(issue *pb.Issue) bool { return issue.Type == kind }) {
				t.Fatalf("missing move conflict %v: %v", kind, blocked.Msg.Issues)
			}
		}
		room := &pb.Room{Id: "move-room", Site: &pb.Site{Id: "main"}, Name: "Аудитория 215",
			Capacity: 40, OpensAt: 480, ClosesAt: 1140}
		if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, admin())); err != nil {
			t.Fatal(err)
		}
		move.Date, move.RoomId, move.StartMinute = free[1], room.Id, new(int32(900))
		moved, err := client.EventMove(ctx, signed(move, as("publisher")))
		if err != nil || moved.Msg.Event.GetId() != move.EventId || moved.Msg.Event.Revision != move.Revision+1 ||
			moved.Msg.Event.SeriesId == "" || moved.Msg.Event.Details.DurationMinutes != 100 {
			t.Fatalf("move series occurrence: %v, %v", moved, err)
		}
		if _, err := client.EventMove(ctx, signed(move, as("publisher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("stale move accepted: %v", err)
		}
		history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: move.EventId}, admin()))
		if err != nil || len(history.Msg.Changes) != 1 {
			t.Fatalf("move history: %v, %v", history, err)
		}
		change := history.Msg.Changes[0]
		if change.Before.Details.Date != free[0] || change.After.Details.Date != move.Date ||
			change.Status != scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED || change.AuthorId != "publisher" ||
			change.Reason != move.Reason || change.DecidedAt == "" {
			t.Fatal(change)
		}
		assertBalance(0, 8)
		for _, entry := range preview() {
			occupied := slices.ContainsFunc(entry.Blockers, func(reason string) bool { return strings.HasPrefix(reason, "Площадка уже занята") })
			if entry.Date == free[0] && occupied || entry.Date == free[2] && !occupied {
				t.Fatalf("wrong room availability after moving one occurrence: %v", entry)
			}
		}
		want := []string{response.Msg.EventIds[0], response.Msg.EventIds[2], fourth.Msg.EventId, replacement.Msg.EventId}
		slices.Sort(want)
		for _, user := range []string{"teacher", "student"} {
			view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{
				DateFrom: all[0], DateTo: all[3],
			}}, as(user)))
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, event := range view.Msg.Events {
				if event.Id == move.EventId && (event.Details.Date != move.Date || event.Details.RoomId != room.Id ||
					event.Details.GetStartMinute() != move.GetStartMinute()) {
					t.Fatalf("%s has the wrong moved lesson: %v", user, event)
				}
				if event.Id == response.Msg.EventIds[2] && (event.Details.Date != free[2] || event.Revision != publishedRevisions[event.Id] ||
					event.Details.RoomId != grid.RoomId || event.Details.GetStartMinute() != 540) {
					t.Fatalf("sibling occurrence changed: %v", event)
				}
				got = append(got, event.Id)
			}
			slices.Sort(got)
			if !slices.Equal(want, got) {
				t.Fatalf("%s calendar: got %v, want %v", user, got, want)
			}
		}

		t.Run("cancel the moved occurrence and release its hours once", func(t *testing.T) {
			// The ledger keeps the original two hours even after the norm changes.
			work.Msg.Item.PlannedHours, work.Msg.Item.HoursPerClass = 84, 3
			updated, err := saveWorkload(work.Msg.Item)
			if err != nil {
				t.Fatal(err)
			}
			day.Revision = updated.Msg.Item.Revision
			source := &rpc.EventWorkloadFetchRequest{EventId: move.EventId}
			for _, user := range []string{"student", "teacher"} {
				if _, err := client.EventWorkloadFetch(ctx, signed(source, as(user))); connect.CodeOf(err) != connect.CodePermissionDenied {
					t.Fatalf("%s could inspect the workload: %v", user, err)
				}
			}
			checkSource := func(info *rpc.EventWorkload, remaining int32) {
				t.Helper()
				if info.GetItem().GetId() != day.WorkloadId || info.GetPlacementHours() != 2 ||
					info.GetRemainingHours() != remaining || info.GetItem().GetHoursPerClass() != 3 {
					t.Fatalf("unexpected lesson workload for balance %d: %v", remaining, info)
				}
			}
			before, err := client.EventWorkloadFetch(ctx, signed(source, as("publisher")))
			if err != nil {
				t.Fatal(err)
			}
			checkSource(before.Msg.Workload, 76)
			request := &rpc.EventCancelRequest{EventId: move.EventId, Revision: moved.Msg.Event.Revision, Reason: "Практикум отменён"}
			cancel := func(user string) (*connect.Response[rpc.EventCancelResponse], error) {
				return client.EventCancel(ctx, signed(request, as(user)))
			}
			for _, user := range []string{"teacher", "student", "scheduler", "reviewer"} {
				if _, err := cancel(user); connect.CodeOf(err) != connect.CodePermissionDenied {
					t.Fatalf("%s cancellation: %v", user, err)
				}
			}
			request.Revision--
			if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("accepted a pre-move revision: %v", err)
			}
			request.Revision++
			request.Reason = " "
			if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("accepted an empty reason: %v", err)
			}
			assertBalance(0, 8)
			request.Reason = "Практикум отменён"
			for range 2 {
				result, err := cancel("publisher")
				if err != nil || result.Msg.Event.GetStatus() != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED ||
					result.Msg.Event.Id != move.EventId || result.Msg.Event.Revision != request.Revision+1 {
					t.Fatalf("cancel or retry: %v, %v", result, err)
				}
				checkSource(result.Msg.Workload, 78)
				assertBalance(0, 6)
			}
			reopened, err := client.EventWorkloadFetch(ctx, signed(source, as("scheduler")))
			if err != nil {
				t.Fatal(err)
			}
			checkSource(reopened.Msg.Workload, 78)
			request.Reason = "Другая причина"
			if _, err := cancel("publisher"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("conflicting cancellation reported as a successful retry: %v", err)
			}
			history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: move.EventId}, admin()))
			if err != nil || len(history.Msg.Changes) != 2 {
				t.Fatalf("expected one move and one cancellation: %v, %v", history, err)
			}
			action := history.Msg.Changes[1]
			if action.Type != scheduleenum.ChangeType_CHANGE_TYPE_CANCEL || action.Reason != "Практикум отменён" ||
				action.AuthorId != "publisher" || action.DecidedAt == "" || action.Before.Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED ||
				action.After.Status != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED {
				t.Fatal(action)
			}
			grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{
				Day:    &rpc.WorkloadDay{WorkloadId: day.WorkloadId, Revision: day.Revision, Date: move.Date},
				RoomId: move.RoomId, StartMinute: move.GetStartMinute(),
			}, as("scheduler")))
			if err != nil || len(grid.Msg.Dates) != 1 || len(grid.Msg.Dates[0].Blockers) != 0 {
				t.Fatalf("cancelled slot still blocked: %v, %v", grid, err)
			}
			for _, user := range []string{"teacher", "student"} {
				view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Personal: true, Filter: dateRange}, as(user)))
				if err != nil {
					t.Fatal(err)
				}
				var ids []string
				for _, event := range view.Msg.Events {
					ids = append(ids, event.Id)
					if event.Id == move.EventId {
						if event.Status != scheduleenum.EventStatus_EVENT_STATUS_CANCELLED || event.Details.Date != move.Date ||
							event.Details.GetStartMinute() != move.GetStartMinute() || event.Details.RoomId != move.RoomId {
							t.Fatalf("%s lost the cancellation at the moved slot: %v", user, event)
						}
					} else if event.Status != scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED || event.Revision != publishedRevisions[event.Id] {
						t.Fatalf("cancellation changed another lesson: %v", event)
					}
				}
				slices.Sort(ids)
				if !slices.Equal(ids, want) {
					t.Fatalf("%s calendar after cancellation: %v", user, ids)
				}
			}
		})
	})

	t.Run("placement attendance from dated subgroups and whole groups", func(t *testing.T) {
		for _, student := range []struct{ recordBook, until string }{
			{"1024001", "2026-12-17"}, {"1024002", "2026-12-24"},
		} {
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
				RecordBook: student.recordBook, Group: "301", Subgroup: "1", DateFrom: "2026-12-17", DateTo: student.until,
			}}, as("admin")))
			if err != nil {
				t.Fatal(err)
			}
		}
		saved, err := saveWorkload(&rpc.WorkloadItem{
			TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LAB,
			Audiences: []*pb.Audience{{Group: "301", Subgroup: "1", Course: 3}, {Group: "402", Course: 4}},
			DateFrom:  "2026-12-17", DateTo: "2026-12-25", PlannedHours: 4, HoursPerClass: 2,
		})
		if err != nil {
			t.Fatal(err)
		}
		item := saved.Msg.Item
		day := &rpc.WorkloadDay{WorkloadId: item.Id, Revision: item.Revision}
		t.Run("lecture selection by subject and date", func(t *testing.T) {
			lecture := proto.CloneOf(item)
			lecture.Id, lecture.Revision = "", 0
			lecture.Type = scheduleenum.EventType_EVENT_TYPE_LECTURE
			created, err := saveWorkload(lecture)
			if err != nil {
				t.Fatal(err)
			}
			lecture.Audiences = []*pb.Audience{{Group: "301", Course: 3}}
			lecture.DateFrom = "2026-12-18"
			second, err := saveWorkload(lecture)
			if err != nil {
				t.Fatal(err)
			}
			for _, check := range []struct {
				date       string
				want       int32
				audiences  []int32
				allPeriods bool
			}{
				{"2026-12-17", 14, []int32{2, 12}, false},
				{"2026-12-24", 13, []int32{1, 12}, false},
				{"2026-12-25", 0, []int32{0, 12}, false},
				{"2026-12-16", 0, nil, false},
				{"2026-12-16", 0, []int32{0, 12}, true},
			} {
				filter := &rpc.LectureWorkloadFilter{SubjectId: item.SubjectId, Date: check.date, IncludeAllPeriods: check.allPeriods}
				res, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: item.TermId, Lecture: filter}, as("scheduler")))
				if err != nil {
					t.Fatal(err)
				}
				found, foundSecond := false, false
				for _, row := range res.Msg.Items {
					if row.Type != lecture.Type || row.SubjectId != filter.SubjectId {
						t.Fatalf("unexpected lecture candidate %v", row)
					}
					if row.Id == created.Msg.Item.Id {
						found = true
						if row.ExpectedAttendance != check.want {
							t.Fatalf("attendance on %s: got %d, want %d", check.date, row.ExpectedAttendance, check.want)
						}
						if !slices.Equal(row.AudienceAttendance, check.audiences) {
							t.Fatalf("attendance by audience on %s: got %v, want %v", check.date, row.AudienceAttendance, check.audiences)
						}
					}
					if row.Id == second.Msg.Item.Id {
						foundSecond = true
						if row.ExpectedAttendance != 20 || !slices.Equal(row.AudienceAttendance, []int32{20}) {
							t.Fatalf("attendance of whole group: %v", row)
						}
					}
				}
				if foundSecond != (check.allPeriods || check.date >= lecture.DateFrom) {
					t.Fatalf("second lecture present = %t for %v", foundSecond, filter)
				}
				if found != (check.audiences != nil) {
					t.Fatalf("lecture present = %t for %v", found, filter)
				}
			}
		})
		grid := func(want int32) {
			t.Helper()
			result, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: day}, as("scheduler")))
			if err != nil || result.Msg.ExpectedAttendance != want {
				t.Fatalf("attendance on %s: %v, %v; want %d participants", day.Date, result, err, want)
			}
		}
		day.Date = "2026-12-24"
		grid(13)
		day.Date = "2026-12-25"
		grid(0)
		day.ExpectedAttendance = 15
		grid(15)
		day.ExpectedAttendance = 0
		day.Date = "2026-12-17"
		day.Repeat = &rpc.WorkloadRepeat{DateTo: "2026-12-24", Weekday: 4, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}
		grid(14)
		placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: day, RoomId: "a214", StartMinute: 510, RequestId: "41d4241f-87fb-479f-b547-bc14ec16b36f",
			SelectedDates: []string{"2026-12-17", "2026-12-24"},
		}, as("scheduler")))
		if err != nil || len(placed.Msg.EventIds) != 2 {
			t.Fatalf("place a series with automatic attendance: %v, %v", placed, err)
		}
		for i, id := range placed.Msg.EventIds {
			event, err := storage.New(db).Event(ctx, id)
			if want := []int32{14, 13}[i]; err != nil || event.ExpectedAttendance != want {
				t.Fatalf("saved attendance: %d, %v; want %d", event.ExpectedAttendance, err, want)
			}
		}
	})

	t.Run("lecture move rechecks dated roster at submission and approval", func(t *testing.T) {
		room := &pb.Room{Id: "move-roster", Site: &pb.Site{Id: "main"}, Name: "Проверка переноса", Capacity: 13, OpensAt: 480, ClosesAt: 1140}
		saveRoom := func(capacity int32) {
			room.Capacity = capacity
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{room}}}, admin()))
			if err != nil {
				t.Fatal(err)
			}
		}
		saveRoom(13)
		// Use the dated assignments set up explicitly for this example.
		assign := func(book, from, to string) {
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{SubgroupAssignment: &rpc.SubgroupAssignment{
				RecordBook: book, Group: "301", Subgroup: "move", DateFrom: from, DateTo: to,
			}}, admin()))
			if err != nil {
				t.Fatal(err)
			}
		}
		first, target := "2027-01-18", "2027-01-19"
		assign("1024001", first, target)
		row := func(group, subgroup string, course int32) *rpc.WorkloadItem {
			res, err := saveWorkload(&rpc.WorkloadItem{TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
				DateFrom: first, DateTo: target, Audiences: []*pb.Audience{{Group: group, Subgroup: subgroup, Course: course}}, PlannedHours: 4, HoursPerClass: 2})
			if err != nil {
				t.Fatal(err)
			}
			return res.Msg.Item
		}
		a, b := row("301", "move", 3), row("402", "", 4)
		place, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{Day: &rpc.WorkloadDay{WorkloadId: a.Id, Revision: a.Revision, Date: first,
			AdditionalWorkloads: []*rpc.WorkloadRef{{Id: b.Id, Revision: b.Revision}}}, RoomId: room.Id, StartMinute: 510, RequestId: "c13ac268-0e55-458d-a81a-000000000021"}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		id := place.Msg.EventId
		revision := assignInstructor(t, id, first)
		pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, admin()))
		if err != nil || len(pub.Msg.Events) != 1 || pub.Msg.Events[0].Details.ExpectedAttendance != 13 {
			t.Fatalf("publish: %v %v", pub, err)
		}
		req := &rpc.ChangeCreateRequest{EventId: id, Revision: revision + 1, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Date: target, StartMinute: new(int32(510)), Reason: "Проверка переноса"}
		saveRoom(12)
		blocked, err := client.ChangeCreate(ctx, signed(req, admin()))
		if err != nil || blocked.Msg.Change != nil || !slices.ContainsFunc(blocked.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
			t.Fatalf("submission skipped capacity: %v %v", blocked, err)
		}
		saveRoom(13)
		proposal, err := client.ChangeCreate(ctx, signed(req, admin()))
		if err != nil || proposal.Msg.GetChange().GetAfter().GetDetails().GetExpectedAttendance() != 13 {
			t.Fatalf("proposal: %v %v", proposal, err)
		}
		assign("1024002", target, target)
		decision := &rpc.ChangeDecideRequest{Id: proposal.Msg.Change.Id, Approve: true}
		result, err := client.ChangeDecide(ctx, signed(decision, as("reviewer")))
		if err != nil || result.Msg.Change != nil || !slices.ContainsFunc(result.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
			t.Fatalf("approval skipped new roster: %v %v", result, err)
		}
		persisted, err := storage.New(db).Event(ctx, id)
		if err != nil || persisted.Revision != req.Revision || persisted.Date.Format(time.DateOnly) != first || persisted.ExpectedAttendance != 13 {
			t.Fatalf("failed move changed event: %v %v", persisted, err)
		}
		saveRoom(14)
		result, err = client.ChangeDecide(ctx, signed(decision, as("reviewer")))
		if err != nil || result.Msg.GetChange().GetAfter().GetDetails().GetExpectedAttendance() != 14 {
			t.Fatalf("approval did not update snapshot: %v %v", result, err)
		}
		persisted, err = storage.New(db).Event(ctx, id)
		if err != nil || persisted.Revision != req.Revision+1 || persisted.Date.Format(time.DateOnly) != target || persisted.ExpectedAttendance != 14 {
			t.Fatalf("approved move: %v %v", persisted, err)
		}
		history, err := storage.New(db).Change(ctx, decision.Id)
		if err != nil || history.After.ExpectedAttendance != 14 || history.Before.ExpectedAttendance != 13 {
			t.Fatalf("history: %v %v", history, err)
		}
		t.Run("legacy lecture uses exact capacity for the larger count", func(t *testing.T) {
			// Rows that predate migration 00010 have an estimate but no source.
			if err := db.Model(&models.Event{}).Where("id = ?", id).Updates(map[string]any{"attendance_override": nil, "expected_attendance": 30}).Error; err != nil {
				t.Fatal(err)
			}
			revision := req.Revision + 1
			for _, step := range []struct {
				date     string
				extra    int
				required int32
			}{{first, 12, 30}, {target, 21, 35}} {
				date, err := time.Parse(time.DateOnly, step.date)
				if err != nil {
					t.Fatal(err)
				}
				var extra []models.SubgroupMembership
				for i := 0; i < step.extra; i++ {
					extra = append(extra, models.SubgroupMembership{StudentID: fmt.Sprintf("legacy-%d", i), Group: "301", Subgroup: "move", DateFrom: date, DateTo: date})
				}
				if err := db.Create(&extra).Error; err != nil {
					t.Fatal(err)
				}
				move := &rpc.EventMoveRequest{EventId: id, Revision: revision, Date: step.date, StartMinute: new(int32(510)), RoomId: room.Id, Reason: "Проверка старого занятия"}
				saveRoom(step.required - 1)
				denied, err := client.EventMove(ctx, signed(move, admin()))
				if err != nil || denied.Msg.Event != nil || !slices.ContainsFunc(denied.Msg.Issues, func(i *pb.Issue) bool { return i.Type == scheduleenum.IssueType_ISSUE_TYPE_CAPACITY }) {
					t.Fatalf("insufficient legacy capacity: %v %v", denied, err)
				}
				saveRoom(step.required)
				moved, err := client.EventMove(ctx, signed(move, admin()))
				if err != nil || moved.Msg.GetEvent().GetId() != id || moved.Msg.Event.Details.ExpectedAttendance != step.required {
					t.Fatalf("exact legacy capacity: %v %v", moved, err)
				}
				revision = moved.Msg.Event.Revision
			}
		})
	})

	t.Run("holiday rejects manual drafts, series and publication", func(t *testing.T) {
		lesson := &rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
			Audiences: []*pb.Audience{{Group: "301", Course: 3}}, InstructorId: "teacher",
			Date: "2027-01-12", StartMinute: new(int32(540)), DurationMinutes: 90, RoomId: "a214", ExpectedAttendance: 20,
		}}
		before, err := client.EventSave(ctx, signed(lesson, admin()))
		if err != nil {
			t.Fatal(err)
		}
		draft := before.Msg.Events[0]
		_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{
			Holidays: []*pb.Holiday{{Date: lesson.Details.Date, Name: "Контрольный праздник"}},
		}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		result, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: draft.Id, Revision: draft.Revision}, admin()))
		if err != nil || len(result.Msg.Events) != 0 || !slices.ContainsFunc(result.Msg.Issues, func(i *pb.Issue) bool {
			return i.Type == scheduleenum.IssueType_ISSUE_TYPE_HOLIDAY
		}) {
			t.Fatalf("publication on a newly added holiday: %v, %v", result, err)
		}
		if _, err := client.EventSave(ctx, signed(lesson, admin())); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("created manual draft on holiday: %v", err)
		}
		lesson.Details.Date = "2027-01-05"
		lesson.Series = &pb.Series{Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY, DateTo: "2027-01-12",
			Slots: []*pb.WeeklySlot{{Weekday: 2, StartMinute: 540, DurationMinutes: 90}},
		}
		if _, err := client.EventSave(ctx, signed(lesson, admin())); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("saved series containing holiday: %v", err)
		}
		found, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
			Filter: &pb.ScheduleFilter{DateFrom: lesson.Details.Date}, IncludeDrafts: true,
		}, admin()))
		if err != nil || len(found.Msg.Events) != 0 {
			t.Fatalf("partial series persisted: %v, %v", found, err)
		}
	})

	t.Run("holiday dates must belong to a semester", func(t *testing.T) {
		save := func(c *pb.Catalog) error {
			_, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: c}, admin()))
			return err
		}
		term := &pb.Term{Id: "holiday-bounds", Name: "Тестовый семестр", DateFrom: "2028-09-01", DateTo: "2028-12-31"}
		first := &pb.Holiday{Date: term.DateFrom, Name: "Первый день"}
		last := &pb.Holiday{Date: term.DateTo, Name: "Последний день"}
		if err := save(&pb.Catalog{Terms: []*pb.Term{term}, Holidays: []*pb.Holiday{first, last}}); err != nil {
			t.Fatal(err)
		}
		for _, date := range []string{"2028-08-31", "2029-01-01"} {
			err := save(&pb.Catalog{Holidays: []*pb.Holiday{
				{Date: first.Date, Name: "Не должно сохраниться"}, {Date: date, Name: "За границей"},
			}})
			if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), date) {
				t.Fatalf("holiday outside semester %s: %v", date, err)
			}
		}
		term.DateTo = "2028-12-30"
		if err := save(&pb.Catalog{Terms: []*pb.Term{term}}); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("shrunk semester past an existing holiday: %v", err)
		}
		fetched, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		c := fetched.Msg.Catalog
		if !slices.ContainsFunc(c.Terms, func(row *pb.Term) bool { return row.Id == term.Id && row.DateTo == last.Date }) {
			t.Fatal("rejected date change affected semester")
		}
		var dates []string
		for _, day := range c.Holidays {
			if day.Date >= "2028-08-31" && day.Date <= "2029-01-01" {
				dates = append(dates, day.Date+" "+day.Name)
			}
		}
		if !slices.Equal(dates, []string{first.Date + " " + first.Name, last.Date + " " + last.Name}) {
			t.Fatalf("saved holidays after rejected requests: %v", dates)
		}
	})

	t.Run("lecture stream places one event per date and charges every workload", func(t *testing.T) {
		makeRow := func(group string, course, planned int32) *rpc.WorkloadItem {
			result, err := saveWorkload(&rpc.WorkloadItem{
				TermId: "term", SubjectId: "subject", DepartmentId: plannerDepartment, Type: scheduleenum.EventType_EVENT_TYPE_LECTURE,
				Audiences: []*pb.Audience{{Group: group, Course: course}}, DateFrom: "2027-01-13", DateTo: "2027-01-31",
				PlannedHours: planned, HoursPerClass: 2,
			})
			if err != nil {
				t.Fatal(err)
			}
			return result.Msg.Item
		}
		first, second := makeRow("301", 3, 6), makeRow("402", 4, 4)
		ref := func(row *rpc.WorkloadItem) *rpc.WorkloadRef {
			return &rpc.WorkloadRef{Id: row.Id, Revision: row.Revision}
		}
		day := &rpc.WorkloadDay{WorkloadId: first.Id, Revision: first.Revision, AdditionalWorkloads: []*rpc.WorkloadRef{ref(second)},
			Date: "2027-01-14", Repeat: &rpc.WorkloadRepeat{DateTo: "2027-01-28", Weekday: 4, Recurrence: scheduleenum.Recurrence_RECURRENCE_WEEKLY}}
		request := &rpc.WorkloadGridFetchRequest{Day: day, RoomId: "a214", StartMinute: 510}
		grid, err := client.WorkloadGridFetch(ctx, signed(request, admin()))
		if err != nil || grid.Msg.ExpectedAttendance != 32 || len(grid.Msg.SelectedItems) != 2 || len(grid.Msg.Dates) != 3 || len(grid.Msg.Dates[0].Blockers) == 0 {
			t.Fatalf("32 students cannot use a 30-seat room: %v, %v", grid, err)
		}
		_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: &pb.Catalog{Rooms: []*pb.Room{
			{Id: "stream-room", Site: &pb.Site{Id: "main"}, Name: "Поточная", Capacity: 32, OpensAt: 480, ClosesAt: 1140},
		}}}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		request.RoomId = "stream-room"
		grid, err = client.WorkloadGridFetch(ctx, signed(request, admin()))
		if err != nil || len(grid.Msg.Dates[0].Blockers) > 0 {
			t.Fatalf("room with exactly 32 seats: %v, %v", grid, err)
		}
		place := &rpc.WorkloadPlaceRequest{Day: day, RoomId: request.RoomId, StartMinute: 510,
			SelectedDates: []string{"2027-01-14", "2027-01-21", "2027-01-28"}, RequestId: "cb2b67d3-c5aa-43d9-ba00-000000000001"}
		if _, err := client.WorkloadPlace(ctx, signed(place, admin())); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("overspent second workload: %v", err)
		}
		place.SelectedDates = place.SelectedDates[:2]
		day.AdditionalWorkloads[0].Revision++
		if _, err := client.WorkloadPlace(ctx, signed(place, admin())); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted stale workload: %v", err)
		}
		day.AdditionalWorkloads[0] = ref(first)
		if _, err := client.WorkloadPlace(ctx, signed(place, admin())); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("accepted duplicate workload: %v", err)
		}
		day.AdditionalWorkloads[0] = ref(second)
		// Another planner occupies only the second date after this series preview.
		other, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day:    &rpc.WorkloadDay{WorkloadId: second.Id, Revision: second.Revision, Date: "2027-01-21"},
			RoomId: "a214", StartMinute: 510, RequestId: "cb2b67d3-c5aa-43d9-ba00-000000000002",
		}, admin()))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := client.WorkloadPlace(ctx, signed(place, admin())); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("accepted new conflict on second date: %v", err)
		}
		after, err := client.WorkloadGridFetch(ctx, signed(request, admin()))
		if err != nil || len(after.Msg.Dates[0].Blockers) != 0 || len(after.Msg.Dates[1].Blockers) == 0 ||
			after.Msg.SelectedItems[0].DraftHours != 0 || after.Msg.SelectedItems[1].DraftHours != 2 {
			t.Fatalf("series failure leaked a draft or charge: %v, %v", after, err)
		}
		if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: other.Msg.EventId, Revision: 1}, admin())); err != nil {
			t.Fatal(err)
		}
		placed, err := client.WorkloadPlace(ctx, signed(place, admin()))
		if err != nil || len(placed.Msg.EventIds) != 2 {
			t.Fatalf("place two common lectures: %v, %v", placed, err)
		}
		day.WorkloadId, day.AdditionalWorkloads[0] = second.Id, ref(first)
		again, err := client.WorkloadPlace(ctx, signed(place, admin()))
		if err != nil || !slices.Equal(again.Msg.EventIds, placed.Msg.EventIds) {
			t.Fatalf("reordered replay: %v, %v", again, err)
		}
		checkHours := func(drafts, published int32) {
			t.Helper()
			reply, err := client.EventWorkloadFetch(ctx, signed(&rpc.EventWorkloadFetchRequest{EventId: placed.Msg.EventIds[1]}, admin()))
			if err != nil || len(reply.Msg.Workload.Items) != 2 || reply.Msg.Workload.PlacementHours != 2 {
				t.Fatalf("shared card: %v, %v", reply, err)
			}
			for _, row := range reply.Msg.Workload.Items {
				if row.DraftHours != drafts || row.PublishedHours != published {
					t.Fatalf("wrong workload balance: %v", row)
				}
			}
		}
		checkHours(4, 0)
		if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: placed.Msg.EventIds[0], Revision: 1}, admin())); err != nil {
			t.Fatal(err)
		}
		checkHours(2, 0)
		id := placed.Msg.EventIds[1]
		revision := assignInstructor(t, id, "2027-01-21")
		pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: id, Revision: revision}, admin()))
		if err != nil || len(pub.Msg.Events) != 1 || len(pub.Msg.Events[0].Details.Audiences) != 2 {
			t.Fatalf("publish shared event: %v, %v", pub, err)
		}
		checkHours(0, 2)
		moved, err := client.EventMove(ctx, signed(&rpc.EventMoveRequest{EventId: id, Revision: revision + 1, Date: "2027-01-22",
			StartMinute: new(int32(510)), RoomId: request.RoomId, Reason: "Перенос"}, admin()))
		if err != nil || moved.Msg.GetEvent().GetId() != id {
			t.Fatalf("move: %v, %v", moved, err)
		}
		checkHours(0, 2)
		if _, err := client.EventCancel(ctx, signed(&rpc.EventCancelRequest{EventId: id, Revision: revision + 2, Reason: "Отмена"}, admin())); err != nil {
			t.Fatal(err)
		}
		checkHours(0, 0)
	})
}

func assignPlacedInstructor(t *testing.T, client serviceconnect.SchedulaServiceClient, headers map[string]string, id, date string) int32 {
	t.Helper()
	view, err := client.ScheduleFetch(t.Context(), signed(&rpc.ScheduleFetchRequest{
		Filter: &pb.ScheduleFilter{DateFrom: date, DateTo: date}, IncludeDrafts: true,
	}, headers))
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(view.Msg.Events, func(event *pb.Event) bool { return event.Id == id })
	if i < 0 {
		t.Fatalf("placed draft %s not found on %s", id, date)
	}
	event := view.Msg.Events[i]
	if event.Details.InstructorId != "" {
		t.Fatalf("draft already has an instructor: %v", event)
	}
	event.Details.InstructorId = "teacher"
	saved, err := client.EventSave(t.Context(), signed(&rpc.EventSaveRequest{
		Id: event.Id, Revision: event.Revision, Details: event.Details,
	}, headers))
	if err != nil || len(saved.Msg.Events) != 1 || saved.Msg.Events[0].Details.InstructorId != "teacher" {
		t.Fatalf("assign instructor to placed event: %v, %v", saved, err)
	}
	return saved.Msg.Events[0].Revision
}

func signed[T any](msg *T, headers map[string]string) *connect.Request[T] {
	req := connect.NewRequest(msg)
	for key, value := range headers {
		req.Header().Set(key, value)
	}
	return req
}

type testDirectory struct {
	sharedTeaching bool
	mdmconnect.UnimplementedUserServiceHandler
	mdmconnect.UnimplementedUserDirectoryServiceHandler
	testingRevoked           *atomic.Bool
	studentFacetsUnavailable *atomic.Bool
	transferReviewRevoked    *atomic.Bool
}

func (d testDirectory) UserFetchByUUID(_ context.Context, req *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	roles := map[string]mdmenum.UserRole{
		"student-2": mdmenum.UserRole_USER_ROLE_STUDENT,
		"teacher-2": mdmenum.UserRole_USER_ROLE_TEACHER,
		"admin":     mdmenum.UserRole_USER_ROLE_ADMIN, "student": mdmenum.UserRole_USER_ROLE_STUDENT, "teacher": mdmenum.UserRole_USER_ROLE_TEACHER,
	}
	permissions := map[string][]string{
		"tester":           {"schedule_testing.fetch"},
		"scheduler":        {"schedule_drafts.post"},
		"scheduler-2":      {"schedule_drafts.post"},
		"room-reader":      {"infrastructure.fetch"},
		"head":             {"schedule_assignments.post"},
		"head-colleague":   {"schedule_assignments.post"},
		"foreign-head":     {"schedule_assignments.post"},
		"publisher":        {"schedule_publication.post"},
		"reviewer":         {"schedule_changes.post"},
		"legacy-editor":    {"schedule.post"},
		"classroom-editor": {"computer_classes.post"},
		"kafedra-reviewer": {"schedule_transfer_review.post"},
		"other-kafedra":    {"schedule_transfer_review.post"},
		"deanery-reviewer": {"schedule_transfer_review.post"},
		"other-deanery":    {"schedule_transfer_review.post"},
	}
	departments := map[string][]mdmenum.UserEmployeeDepartment{
		"head":             {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"head-colleague":   {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"foreign-head":     {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY},
		"teacher":          {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"kafedra-reviewer": {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII},
		"other-kafedra":    {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GIGIENY},
		"deanery-reviewer": {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA},
		"other-deanery":    {mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_PEDIATRICHESKOGO_FAKULTETA},
	}
	role := roles[req.Msg.Uuid]
	if len(permissions[req.Msg.Uuid]) != 0 {
		role = mdmenum.UserRole_USER_ROLE_STAFF
	}
	if req.Msg.Uuid == "tester" && d.testingRevoked.Load() {
		delete(permissions, "tester")
	}
	if req.Msg.Uuid == "kafedra-reviewer" && d.transferReviewRevoked != nil && d.transferReviewRevoked.Load() {
		delete(permissions, "kafedra-reviewer")
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: &mdmentity.User{
		Id: 1, Uuid: req.Msg.Uuid, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE, Roles: []mdmenum.UserRole{role},
	}, EffectivePermissions: permissions[req.Msg.Uuid], Departments: departments[req.Msg.Uuid]}), nil
}

func (d testDirectory) UserDirectoryFetch(_ context.Context, req *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if req.Msg.ProfileKind == "student" {
		if req.Msg.IncludeFacets && req.Msg.ActiveStudentsOnly && req.Msg.Limit == 1 {
			if d.studentFacetsUnavailable != nil && d.studentFacetsUnavailable.Load() {
				return nil, connect.NewError(connect.CodeUnavailable, errors.New("student counts unavailable"))
			}
			return connect.NewResponse(&mdm.UserDirectoryFetchResponse{ProfileKind: "student", StudentFacets: []*mdm.UserDirectoryStudentFacet{
				{Group: "402", Course: 4, Count: 12, FacultyCode: 20, FacultyName: "Педиатрический ф."},
				{Group: "301", Course: 3, Count: 12, FacultyCode: 10, FacultyName: "Лечебный ф."},
				{Group: "301", Course: 3, Count: 8, FacultyCode: 10, FacultyName: "Лечебный ф."},
				{Group: "", Count: 1},
			}}), nil
		}
		var id string
		switch {
		case req.Msg.Limit == 2 && req.Msg.StudentGroup == "301" && req.Msg.ActiveStudentsOnly:
			id = map[string]string{"1024001": "student", "1024002": "student-2"}[req.Msg.RecordBook]
		case req.Msg.Limit == 1 && len(req.Msg.UserUuids) == 1 && req.Msg.ActiveStudentsOnly:
			id = req.Msg.UserUuids[0]
		default:
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expected a scoped active enrollment lookup"))
		}
		result := &mdm.UserDirectoryFetchResponse{ProfileKind: "student"}
		if id == "student" || id == "student-2" {
			entry := &mdm.UserDirectoryEntry{Uuid: id, Students: []*mdm.UserDirectoryStudent{{Group: " 301 "}}}
			if id == "student" && req.Msg.StudentGroup == "" {
				entry.Students = append(entry.Students, &mdm.UserDirectoryStudent{Group: "402", Status: mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED})
			}
			result.Users = []*mdm.UserDirectoryEntry{entry}
		}
		return connect.NewResponse(result), nil
	}
	if d.sharedTeaching && req.Msg.ProfileKind == "employee" && req.Msg.Role == mdmenum.UserRole_USER_ROLE_TEACHER && req.Msg.UserStatus == mdmenum.UserStatus_USER_STATUS_ACTIVE {
		result := &mdm.UserDirectoryFetchResponse{ProfileKind: "employee"}
		for _, id := range []string{"teacher", "teacher-2"} {
			if len(req.Msg.UserUuids) == 0 || slices.Contains(req.Msg.UserUuids, id) {
				result.Users = append(result.Users, &mdm.UserDirectoryEntry{Uuid: id, FullName: id, Employees: []*mdm.UserDirectoryEmployee{{Department: mdmenum.UserEmployeeDepartment(plannerDepartment)}}})
			}
		}
		return connect.NewResponse(result), nil
	}
	if ids := req.Msg.UserUuids; (len(ids) != 0 && (len(ids) != 1 || ids[0] != "teacher")) || req.Msg.ProfileKind != "employee" ||
		req.Msg.Role != mdmenum.UserRole_USER_ROLE_TEACHER || req.Msg.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expected a scoped instructor lookup"))
	}
	return connect.NewResponse(&mdm.UserDirectoryFetchResponse{Users: []*mdm.UserDirectoryEntry{{Uuid: "teacher", FullName: "Иванов Михаил", Employees: []*mdm.UserDirectoryEmployee{{Department: mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_GOSPITALNOI_TERAPII}}}}}), nil
}

func testDatabase(t *testing.T) func(*testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("SCHEDULA_TEST_DSN")
	if dsn == "" {
		t.Skip("SCHEDULA_TEST_DSN is not set")
	}
	open := func(t *testing.T, dsn string) *gorm.DB {
		t.Helper()
		db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard, TranslateError: true})
		if err != nil {
			t.Fatal(err)
		}
		pool, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = pool.Close() })
		return db
	}
	base := open(t, dsn)
	schema := "schedula_test_" + strings.ToLower(rand.Text())
	if err := base.Exec("CREATE SCHEMA " + schema).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := base.Exec("DROP SCHEMA " + schema + " CASCADE").Error; err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	db := open(t, u.String())
	if _, err := testMigrations(t, db).Up(t.Context()); err != nil {
		t.Fatal(err)
	}
	return func(t *testing.T) *gorm.DB { return open(t, u.String()) }
}

func testMigrations(t *testing.T, db *gorm.DB) *goose.Provider {
	t.Helper()
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	files, err := fs.Sub(schedula.MigrationsFS, "migrations")
	if err != nil {
		t.Fatal(err)
	}
	migrations, err := goose.NewProvider(goose.DialectPostgres, pool, files)
	if err != nil {
		t.Fatal(err)
	}
	return migrations
}

func TestWorkloadSaveMultipleKinds(t *testing.T) {
	ctx := t.Context()
	client, as, fixture := plannerFixture(t)
	lecture := &rpc.WorkloadItem{
		Id: "cbf31389-131e-47ff-9011-47d3a82ac880", TermId: fixture.TermId, SubjectId: fixture.SubjectId, DepartmentId: fixture.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_LECTURE, Audiences: fixture.Audiences, PlannedHours: 6, HoursPerClass: 2,
	}
	practice := &rpc.WorkloadItem{
		Id: "ce2e1cd4-da09-4efb-abe5-1b27b523f671", TermId: lecture.TermId, SubjectId: lecture.SubjectId, DepartmentId: lecture.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_CLASS, Audiences: lecture.Audiences, HoursPerClass: 3,
	}
	request := &rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{lecture, practice}}
	if _, err := client.WorkloadSave(ctx, signed(request, as("student"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student saved workload: %v", err)
	}
	save := func(request *rpc.WorkloadSaveRequest) (*connect.Response[rpc.WorkloadSaveResponse], error) {
		return client.WorkloadSave(ctx, signed(request, as("scheduler")))
	}
	fetch := func(want int) {
		t.Helper()
		result, err := client.WorkloadFetch(ctx, signed(&rpc.WorkloadFetchRequest{TermId: lecture.TermId}, as("scheduler")))
		if err != nil || len(result.Msg.Items) != want {
			t.Fatalf("expected %d positions: %v %v", want, result, err)
		}
	}
	if _, err := save(request); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid second position was accepted: %v", err)
	}
	fetch(1)

	practice.PlannedHours = 9
	for range 2 {
		result, err := save(request)
		if err != nil || len(result.Msg.Items) != 2 || result.Msg.Item != nil {
			t.Fatalf("create or retry: %v %v", result, err)
		}
		for i, item := range result.Msg.Items {
			input := request.Items[i]
			if item.Id != input.Id || item.Revision != 1 || item.Type != input.Type || item.PlannedHours != input.PlannedHours ||
				item.HoursPerClass != input.HoursPerClass || item.DateFrom != fixture.DateFrom || item.DateTo != fixture.DateTo {
				t.Fatalf("unexpected workload: %v", item)
			}
		}
	}
	fetch(3)

	fixture.DateFrom, fixture.DateTo = "2026-12-01", "2026-12-20"
	legacy, err := save(&rpc.WorkloadSaveRequest{Item: fixture})
	if err != nil {
		t.Fatal(err)
	}
	item := legacy.Msg.Item
	item.DateFrom, item.DateTo = "", ""
	item.PlannedHours++
	lab := &rpc.WorkloadItem{
		Id: "8f32ac99-59a4-4a2e-bec7-810fd265112f", TermId: item.TermId, SubjectId: item.SubjectId, DepartmentId: item.DepartmentId,
		Type: scheduleenum.EventType_EVENT_TYPE_LAB, Audiences: item.Audiences, HoursPerClass: 2,
	}
	edit := &rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{item, lab}}
	if _, err := save(edit); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("invalid new kind was accepted during edit: %v", err)
	}
	fetch(3)

	lab.PlannedHours = 4
	updated, err := save(edit)
	if err != nil || len(updated.Msg.Items) != 2 {
		t.Fatalf("edit workload and add another kind: %v %v", updated, err)
	}
	changed, added := updated.Msg.Items[0], updated.Msg.Items[1]
	if changed.Id != item.Id || changed.Revision != item.Revision+1 || changed.DateFrom != fixture.DateFrom ||
		changed.DateTo != fixture.DateTo || changed.PlannedHours != item.PlannedHours {
		t.Fatalf("unexpected updated workload: %v", changed)
	}
	if added.Id != lab.Id || added.Revision != 1 || added.Type != lab.Type || added.PlannedHours != lab.PlannedHours ||
		added.DateFrom != "2026-11-30" || added.DateTo != "2026-12-26" {
		t.Fatalf("unexpected added workload: %v", added)
	}
	fetch(4)

	lab.Id = "4dec1ad5-4db4-4979-92ed-e777f93b8682"
	if _, err := save(&rpc.WorkloadSaveRequest{Items: []*rpc.WorkloadItem{lab, item}}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale workload edit was accepted alongside a new position: %v", err)
	}
	fetch(4)
}

func TestWorkloadInstructorMigration(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)(t)
	migrations := testMigrations(t, db)
	if _, err := migrations.DownTo(ctx, 19); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"INSERT INTO terms VALUES ('t','Семестр','2026-09-01','2026-12-31')",
		"INSERT INTO subjects(id,name) VALUES ('s','Дисциплина')",
		"INSERT INTO faculties(id,name,revision) VALUES ('f','Факультет',1)",
		`INSERT INTO course_plans(id,revision,term_id,faculty_id,course,date_from,date_to,groups,disciplines,calendar)
		VALUES ('p',1,'t','f',1,'2026-09-01','2026-12-31','[]','[{"ID":"line","SubjectID":"s","InstructorID":"teacher","Type":1,"PlannedHours":4,"HoursPerClass":2}]','[{"Type":1,"DateFrom":"2026-09-01T00:00:00Z","DateTo":"2026-12-31T00:00:00Z"}]')`,
		`INSERT INTO workload_items(id,revision,term_id,subject_id,type,audiences,instructor_id,date_from,date_to,planned_hours,hours_per_class,duration_minutes)
		VALUES ('w',1,'t','s',1,'[{"Group":"301"}]','teacher','2026-09-01','2026-12-31',4,2,100)`,
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	assertTeachers := func() {
		t.Helper()
		var matches bool
		if err := db.Raw(`SELECT w.instructor_id = 'teacher' AND p.disciplines->0->>'InstructorID' = 'teacher'
			FROM workload_items w, course_plans p WHERE w.id='w' AND p.id='p'`).Scan(&matches).Error; err != nil || !matches {
			t.Fatal(matches, err)
		}
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	assertTeachers()
	if _, err := migrations.DownTo(ctx, 19); err != nil {
		t.Fatal(err)
	}
	assertTeachers()
	if _, err := migrations.UpTo(ctx, 20); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("ALTER TABLE workload_items DROP CONSTRAINT workload_owner, DROP COLUMN instructor_id").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE course_plans SET disciplines = disciplines #- '{0,InstructorID}' WHERE id = 'p'").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE workload_items SET instructor_id = 'teacher' WHERE id = 'w'").Error; err != nil {
		t.Fatal(err)
	}
	var repaired bool
	if err := db.Raw(`SELECT w.instructor_id = 'teacher' AND p.disciplines->0->>'InstructorID' IS NULL
		AND p.disciplines->0->>'SubjectID' = 's' AND w.planned_hours = 4
		FROM workload_items w, course_plans p WHERE w.id='w' AND p.id='p'`).Scan(&repaired).Error; err != nil || !repaired {
		t.Fatal(repaired, err)
	}
}
