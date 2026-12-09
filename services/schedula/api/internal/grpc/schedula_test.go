package grpc_test

import (
	"crypto/rand"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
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

func TestCatalogProjections(t *testing.T) {
	db := testDatabase(t)(t)
	ctx := t.Context()
	var facetsUnavailable atomic.Bool
	token := rand.Text()
	client, _ := startScheduleServer(t, db, testDirectory{studentFacetsUnavailable: &facetsUnavailable}, token)
	staff := map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": "scheduler"}
	student := map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": "student"}
	catalog := baseTestCatalog()
	catalog.Subjects[0].DepartmentId = plannerDepartment
	if err := service.New(storage.New(db), time.UTC, nil).SaveCatalog(ctx, catalog); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		projection          rpc.CatalogProjection
		terms, groups, norm int
	}{
		{rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS, 0, 0, 0},
		{rpc.CatalogProjection_CATALOG_PROJECTION_PLANNER, 1, 0, 0},
		{rpc.CatalogProjection_CATALOG_PROJECTION_WORKLOAD, 1, 2, 5},
	} {
		request := &rpc.CatalogFetchRequest{SummaryOnly: true, Projection: tc.projection}
		response, err := client.CatalogFetch(ctx, signed(request, staff))
		if err != nil {
			t.Fatalf("%s: %v", tc.projection, err)
		}
		out, catalog := response.Msg, response.Msg.GetCatalog()
		if len(catalog.GetSubjects()) != 1 || catalog.GetSubjects()[0].GetId() != "subject" || catalog.GetSubjects()[0].GetDepartmentId() != plannerDepartment ||
			len(catalog.GetTerms()) != tc.terms || len(out.GetStudentGroups()) != tc.groups || len(out.GetAcademicDurations()) != tc.norm ||
			len(catalog.GetSites())+len(catalog.GetRooms())+len(out.GetInstructors())+len(out.GetDepartmentRooms()) != 0 {
			t.Fatalf("%s: %v", tc.projection, out)
		}
		if _, err := client.CatalogFetch(ctx, signed(request, student)); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s for student: %v", tc.projection, err)
		}
	}
	facetsUnavailable.Store(true)
	for _, projection := range []rpc.CatalogProjection{rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS, rpc.CatalogProjection_CATALOG_PROJECTION_PLANNER} {
		if _, err := client.CatalogFetch(ctx, signed(&rpc.CatalogFetchRequest{Projection: projection}, staff)); err != nil {
			t.Fatalf("%s should work without student facets: %v", projection, err)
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
		{"scheduler", &rpc.ScheduleFetchResponse{CanEdit: true, CanSearchSlots: true, CanOpenChangeQueue: true}},
		{"tester", &rpc.ScheduleFetchResponse{CanSearchSlots: true, CanOpenChangeQueue: true}},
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

	var testingRevoked atomic.Bool
	directory := testDirectory{testingRevoked: &testingRevoked}
	client, stop := startScheduleServer(t, db, directory, token)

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

	_, err = client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: baseTestCatalog()}, admin()))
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
	for _, user := range []string{"staff", "tester", "head", "deanery-reviewer"} {
		for _, scope := range []*pb.ScheduleFilter{
			{DateFrom: first.Details.Date, Group: "301"},
			{DateFrom: first.Details.Date, Course: 3},
			{DateFrom: first.Details.Date},
		} {
			view, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{
				Filter: scope, ByGroup: true, IncludeDrafts: true,
			}, as(user)))
			if err != nil {
				t.Fatalf("group calendar for %s: %v", user, err)
			}
			var want []string
			if scope.Group != "" || scope.Course != 0 {
				want = []string{first.Id}
			}
			var ids []string
			for _, event := range view.Msg.Events {
				ids = append(ids, event.Id)
			}
			if !slices.Equal(ids, want) || !slices.Equal(view.Msg.GroupOptions, []string{"301"}) ||
				view.Msg.CanEdit || view.Msg.CanPublish {
				t.Fatalf("group calendar for %s with filter %v: %v", user, scope, view.Msg)
			}
		}
	}
	if _, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter}, as("staff"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("unscoped calendar for staff: %v", err)
	}
	if _, err := client.CalendarEventFetch(ctx, signed(&rpc.CalendarEventFetchRequest{EventId: overlap.Msg.Events[0].Id}, as("staff"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("direct draft link for staff: %v", err)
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
	const freeStart int32 = 745
	move := &rpc.ChangeCreateRequest{
		EventId: first.Id, Revision: first.Revision, Type: scheduleenum.ChangeType_CHANGE_TYPE_MOVE, Reason: reason,
		Date: "2026-11-24", StartMinute: new(freeStart),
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
	decision := &rpc.ChangeDecideRequest{Id: change.Msg.Change.Id, Approve: true, ReviewStep: 1}
	if _, err := client.ChangeDecide(ctx, signed(decision, as("publisher"))); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("publisher could approve a change: %v", err)
	}
	for _, reviewer := range []string{"kafedra-reviewer", "deanery-reviewer"} {
		result, err := client.ChangeDecide(ctx, signed(decision, as(reviewer)))
		if err != nil || result.Msg.GetChange().GetStatus() != scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING {
			t.Fatalf("%s could not forward the change: %v %v", reviewer, result, err)
		}
		decision.ReviewStep = result.Msg.Change.ReviewStep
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
	client, _ = startScheduleServer(t, open(t), directory, token)
	register, err := client.WorkloadFetch(ctx, signed(fetchWorkload, as("scheduler")))
	if err != nil || len(register.Msg.Items) != 1 {
		t.Fatalf("load saved workload after restart: %v %v", register, err)
	}
	position := register.Msg.Items[0]
	if position.Id != workload.Id || position.Revision != 2 || position.PlannedHours != 8 || position.HoursPerClass != 2 ||
		position.DurationMinutes != 100 || position.DateFrom != "2026-11-01" || len(position.Audiences) != 2 || position.Audiences[0].Subgroup != "А" {
		t.Fatalf("incorrect workload after restart: %v", position)
	}
	if items := public(client); len(items) != 1 || items[0].Id != first.Id || items[0].StartMinute != freeStart ||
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

}
