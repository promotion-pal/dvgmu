package grpc_test

import (
	"crypto/rand"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"fesmu/contract/schedula/service/serviceconnect"
)

func TestRemoteSchedule(t *testing.T) {
	store := storage.New(testDatabase(t)(t))
	ctx := t.Context()
	const day = "2026-12-01"
	const nextDay = "2026-12-02"

	mdmMux := http.NewServeMux()
	mdmMux.Handle(mdmconnect.NewUserServiceHandler(testDirectory{}))
	mdmMux.Handle(mdmconnect.NewUserDirectoryServiceHandler(testDirectory{}))
	directory := httptest.NewServer(mdmMux)
	t.Cleanup(directory.Close)
	users := mdmconnect.NewUserServiceClient(directory.Client(), directory.URL)
	students := mdmconnect.NewUserDirectoryServiceClient(directory.Client(), directory.URL)
	svc := service.New(store, time.UTC, grpc.Students(students), "term")
	if err := svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: day, DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Дисциплина"}},
		Sites:    []*pb.Site{{Id: "site", Name: "Корпус", Address: "Адрес"}},
		Rooms:    []*pb.Room{{Id: "room", Site: &pb.Site{Id: "site"}, Name: "Аудитория", Capacity: 60, ClosesAt: 1440}},
		Holidays: []*pb.Holiday{{Date: "2026-12-03", Name: "Праздник"}},
	}); err != nil {
		t.Fatal(err)
	}

	token := rand.Text()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	_, handler := serviceconnect.NewSchedulaServiceHandler(grpc.New(svc, users, students, log),
		connect.WithInterceptors(grpc.Authenticate(token, users, students)))
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	client := serviceconnect.NewSchedulaServiceClient(server.Client(), server.URL)
	as := func(user string) map[string]string {
		return map[string]string{"Authorization": "Bearer " + token, "X-Schedula-User": user}
	}
	sendDay := func(user string, selection *rpc.RemoteDay) (*connect.Response[rpc.EventRemoteResponse], error) {
		return client.EventRemote(ctx, signed(&rpc.EventRemoteRequest{Target: &rpc.EventRemoteRequest_Day{Day: selection}}, as(user)))
	}
	sendEvent := func(user string, event models.Event) (*connect.Response[rpc.EventRemoteResponse], error) {
		return client.EventRemote(ctx, signed(&rpc.EventRemoteRequest{Target: &rpc.EventRemoteRequest_Event{Event: &rpc.RemoteEventRef{
			Id: event.ID, Revision: event.Revision,
		}}}, as(user)))
	}

	const (
		published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
		draft     = scheduleenum.EventStatus_EVENT_STATUS_DRAFT
		cancelled = scheduleenum.EventStatus_EVENT_STATUS_CANCELLED
	)
	makeEvent := func(date string, start int32, status scheduleenum.EventStatus, groups ...string) models.Event {
		t.Helper()
		parsed, err := time.Parse(time.DateOnly, date)
		if err != nil {
			t.Fatal(err)
		}
		event := models.Event{
			ID: rand.Text(), Revision: 1, Status: status, TermID: "term", SubjectID: "subject",
			Type: scheduleenum.EventType_EVENT_TYPE_CLASS, InstructorID: "teacher", Date: &parsed,
			StartMinute: &start, DurationMinutes: 45, RoomID: new("room"),
			MeetingPoint: "У входа", ExpectedAttendance: 20, AuthorID: "admin",
		}
		for _, group := range groups {
			event.Audiences = append(event.Audiences, models.Audience{Group: group, Course: 3})
		}
		if err := store.InsertEvents(ctx, []models.Event{event}); err != nil {
			t.Fatal(err)
		}
		return event
	}
	first := makeEvent(day, 480, published, "301")
	shared := makeEvent(day, 540, published, "301", "503")
	edge := makeEvent(day, 600, published, "301")
	otherGroup := makeEvent(day, 540, published, "503")
	draftEvent := makeEvent(day, 660, draft, "503")
	cancelledEvent := makeEvent(day, 720, cancelled, "301")
	tomorrow := makeEvent(nextDay, 480, published, "301")

	selected := &rpc.RemoteDay{Date: day, Groups: []string{"301"}, StartMinute: new(int32(510)), EndMinute: new(int32(600))}
	if _, err := sendDay("student", selected); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("student bulk change: %v", err)
	}
	if _, err := sendEvent("scheduler", first); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("editor changed publication: %v", err)
	}
	if _, err := sendEvent("publisher", draftEvent); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("publisher changed draft: %v", err)
	}
	if _, err := sendDay("admin", &rpc.RemoteDay{Date: day}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("empty group selection: %v", err)
	}
	if _, err := sendDay("admin", &rpc.RemoteDay{Date: day, AllGroups: true, StartMinute: new(int32(540))}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing interval bound: %v", err)
	}
	if _, err := sendDay("admin", &rpc.RemoteDay{Date: "2026-12-03", AllGroups: true}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("bulk on holiday: %v", err)
	}
	multiDate := httptest.NewRequestWithContext(ctx, http.MethodPost, serviceconnect.SchedulaServiceEventRemoteProcedure,
		strings.NewReader(`{"day":{"dates":["2026-12-01","2026-12-02"],"allGroups":true}}`))
	multiDate.Header.Set("Content-Type", "application/json")
	multiDate.Header.Set("Connect-Protocol-Version", "1")
	for key, value := range as("admin") {
		multiDate.Header.Set(key, value)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, multiDate)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("multiple dates: HTTP %d: %s", response.Code, response.Body)
	}
	assertLocation := func(before models.Event, remote bool) {
		t.Helper()
		got, err := store.Event(ctx, before.ID)
		wantRevision := before.Revision
		if remote {
			wantRevision++
		}
		if err != nil || got.Room.Remote() != remote || got.Revision != wantRevision ||
			got.Status != before.Status || !got.Date.Equal(*before.Date) || *got.StartMinute != *before.StartMinute || got.DurationMinutes != before.DurationMinutes {
			t.Fatalf("event location or schedule changed unexpectedly: %+v (%v)", got, err)
		}
	}
	result, err := sendDay("admin", selected)
	if err != nil || !proto.Equal(result.Msg, &rpc.EventRemoteResponse{Updated: 1, SkippedShared: 1}) {
		t.Fatalf("partial time and group selection: %v, %v", result, err)
	}
	assertLocation(first, true)
	for _, event := range []models.Event{shared, edge, otherGroup, draftEvent, cancelledEvent, tomorrow} {
		assertLocation(event, false)
	}
	if result, err := sendEvent("publisher", edge); err != nil || result.Msg.Updated != 1 {
		t.Fatalf("single publication: %v, %v", result, err)
	}
	if _, err := sendEvent("admin", edge); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale revision: %v", err)
	}
	if result, err := sendDay("scheduler", &rpc.RemoteDay{Date: day, AllGroups: true}); err != nil || result.Msg.Updated != 1 {
		t.Fatalf("whole day with draft permission: %v, %v", result, err)
	}
	assertLocation(draftEvent, true)
	assertLocation(shared, false)
	if result, err := sendDay("admin", &rpc.RemoteDay{Date: day, AllGroups: true}); err != nil || result.Msg.Updated != 2 {
		t.Fatalf("whole day all groups: %v, %v", result, err)
	}
	if result, err := sendDay("admin", &rpc.RemoteDay{Date: day, AllGroups: true}); err != nil || result.Msg.Updated != 0 {
		t.Fatalf("bulk replay: %v, %v", result, err)
	}
	for _, event := range []models.Event{shared, edge, otherGroup} {
		assertLocation(event, true)
	}
	assertLocation(cancelledEvent, false)
	assertLocation(tomorrow, false)

	otherDay := makeEvent("2026-12-05", 580, published, "301")
	lateOnWednesday := makeEvent(nextDay, 600, published, "301")
	result, err = sendDay("admin", &rpc.RemoteDay{
		Date: nextDay, AllGroups: true, StartMinute: new(int32(0)), EndMinute: new(int32(600)),
	})
	if err != nil || result.Msg.Updated != 1 {
		t.Fatalf("from the start of day: %v, %v", result, err)
	}
	assertLocation(tomorrow, true)
	assertLocation(lateOnWednesday, false)
	assertLocation(otherDay, false)
	result, err = sendDay("admin", &rpc.RemoteDay{
		Date: nextDay, AllGroups: true, StartMinute: new(int32(600)), EndMinute: new(int32(1440)),
	})
	if err != nil || result.Msg.Updated != 1 {
		t.Fatalf("until the end of day: %v, %v", result, err)
	}
	assertLocation(lateOnWednesday, true)
	assertLocation(otherDay, false)

	history, err := client.ChangeHistoryFetch(ctx, signed(&rpc.ChangeHistoryFetchRequest{EventId: first.ID}, as("admin")))
	if err != nil || len(history.Msg.Changes) != 1 || history.Msg.Changes[0].Type != scheduleenum.ChangeType_CHANGE_TYPE_REMOTE ||
		history.Msg.Changes[0].Before.Room.Remote || !history.Msg.Changes[0].After.Room.Remote || history.Msg.Changes[0].After.Details.MeetingPoint != "" {
		t.Fatalf("remote history snapshots: %v, %v", history, err)
	}
	filter := &pb.ScheduleFilter{DateFrom: day, DateTo: day, RoomId: models.RemoteRoomID}
	public, err := client.PublicScheduleFetch(ctx, signed(&rpc.PublicScheduleFetchRequest{Filter: filter}, as("")))
	if err != nil || len(public.Msg.Events) != 4 {
		t.Fatalf("remote in public schedule: %v, %v", public, err)
	}
	for _, event := range public.Msg.Events {
		if !event.Remote || event.Room != "Дистанционное обучение" || event.Address != "" {
			t.Fatalf("invalid public remote event: %v", event)
		}
	}
	personal, err := client.ScheduleFetch(ctx, signed(&rpc.ScheduleFetchRequest{Filter: filter, Personal: true}, as("student")))
	if err != nil || len(personal.Msg.Events) != 3 || !personal.Msg.Events[0].Room.Remote {
		t.Fatalf("remote in personal schedule: %v, %v", personal, err)
	}

	workload := &rpc.WorkloadItem{
		Id: "03c24529-d7c2-4702-b88a-cd6e716982fe", TermId: "term", SubjectId: "subject",
		Type: scheduleenum.EventType_EVENT_TYPE_CLASS, DepartmentId: plannerDepartment,
		Audiences: []*pb.Audience{{Group: "301", Course: 3}}, DateFrom: day, DateTo: "2026-12-31",
		PlannedHours: 4, HoursPerClass: 1,
	}
	saved, err := client.WorkloadSave(ctx, signed(&rpc.WorkloadSaveRequest{Item: workload}, as("admin")))
	if err != nil {
		t.Fatal(err)
	}
	placementDay := &rpc.WorkloadDay{
		WorkloadId: saved.Msg.Item.Id, Revision: saved.Msg.Item.Revision, Date: "2026-12-04", ExpectedAttendance: 20,
	}
	grid, err := client.WorkloadGridFetch(ctx, signed(&rpc.WorkloadGridFetchRequest{Day: placementDay}, as("admin")))
	if err != nil || !slices.ContainsFunc(grid.Msg.Cells, func(cell *rpc.WorkloadCell) bool {
		return cell.RoomId == models.RemoteRoomID && cell.StartMinute == 510 && cell.AvailableCount == 1
	}) {
		t.Fatalf("remote room grid placement: %v, %v", grid, err)
	}
	for _, row := range []struct {
		room, requestID string
		start           int32
	}{
		{models.RemoteRoomID, "51d7bfa1-a12e-4e31-b17c-1873ee8d7069", 510},
		{"room", "850c5b37-c5cd-4da3-a7a2-16de2f25937e", 570},
	} {
		placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
			Day: placementDay, RoomId: row.room, StartMinute: row.start, RequestId: row.requestID,
		}, as("admin")))
		if err != nil {
			t.Fatal(err)
		}
		revision := assignPlacedInstructor(t, client, as("admin"), placed.Msg.EventId, placementDay.Date)
		event, err := store.Event(ctx, placed.Msg.EventId)
		if err != nil {
			t.Fatal(err)
		}
		if row.room != models.RemoteRoomID {
			if _, err := sendEvent("scheduler", event); err != nil {
				t.Fatal(err)
			}
			revision++
		}
		publication, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{
			Id: event.ID, Revision: revision,
		}, as("admin")))
		if err != nil || len(publication.Msg.Events) != 1 || !publication.Msg.Events[0].Room.Remote {
			t.Fatalf("remote publication: %v, %v", publication, err)
		}
	}
	balance, err := store.WorkloadByID(ctx, workload.Id)
	if err != nil || balance.PublishedHours != 2 || balance.DraftHours != 0 {
		t.Fatalf("balance after remote placements and publications: %+v, %v", balance, err)
	}
}
