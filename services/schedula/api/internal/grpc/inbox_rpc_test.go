package grpc_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	"fesmu/contract/inboxdelivery"
	notify "fesmu/contract/notification/service"
	pb "fesmu/contract/schedula/entity"
	en "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type inboxSink struct {
	messages []*notify.PublishRequest
	fail     bool
}

func (s *inboxSink) Publish(_ context.Context, req *connect.Request[notify.PublishRequest]) (*connect.Response[notify.PublishResponse], error) {
	if req.Header().Get("Authorization") != "Bearer local" {
		return nil, errors.New("missing inbox token")
	}
	s.messages = append(s.messages, req.Msg)
	if s.fail {
		return nil, errors.New("lost response")
	}
	return connect.NewResponse(&notify.PublishResponse{}), nil
}

func TestSchedulePublicationRPC(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	token := rand.Text()
	as := headersFor(token)
	client, _ := startScheduleServer(t, db, testDirectory{}, token)
	catalog := baseTestCatalog()
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = "2099-12-01", "2099-12-31"
	if _, err := client.CatalogSave(ctx, signed(&rpc.CatalogSaveRequest{Catalog: catalog}, as("admin"))); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO subgroup_memberships(student_id,"group",subgroup,date_from,date_to)
		VALUES ('member','301','1','2099-12-01','2099-12-10'),('other','301','2','2099-12-01','2099-12-31'),
		('inactive','301','1','2099-12-01','2099-12-31')`).Error; err != nil {
		t.Fatal(err)
	}
	save := func(date string, series bool) *pb.Event {
		t.Helper()
		req := &rpc.EventSaveRequest{Details: &pb.EventInput{
			TermId: "term", SubjectId: "subject", Type: en.EventType_EVENT_TYPE_LAB,
			Audiences: []*pb.Audience{{Group: "301", Course: 3, Subgroup: "1"}}, InstructorId: "teacher",
			Date: date, StartMinute: new(int32(600)), DurationMinutes: 45, RoomId: "a214",
		}}
		if series {
			req.Series = &pb.Series{Recurrence: en.Recurrence_RECURRENCE_WEEKLY, DateTo: "2099-12-14",
				Slots: []*pb.WeeklySlot{{Weekday: 1, StartMinute: 600, DurationMinutes: 45}}}
		}
		saved, err := client.EventSave(ctx, signed(req, as("scheduler")))
		if err != nil || len(saved.Msg.Events) == 0 {
			t.Fatalf("save: %v %v", saved, err)
		}
		return saved.Msg.Events[0]
	}
	publish := func(event *pb.Event, series bool) *pb.Event {
		t.Helper()
		req := &rpc.EventPublishRequest{Id: event.Id, Revision: event.Revision, Series: series}
		pub, err := client.EventPublish(ctx, signed(req, as("publisher")))
		if err != nil || len(pub.Msg.Events) == 0 {
			t.Fatalf("publish: %v %v", pub, err)
		}
		if _, err := client.EventPublish(ctx, signed(req, as("publisher"))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("replayed publish: %v", err)
		}
		return pub.Msg.Events[0]
	}
	count := func(table string, want int64) {
		t.Helper()
		var n int64
		if err := db.Table(table).Count(&n).Error; err != nil || n != want {
			t.Fatalf("%s: %d want %d, %v", table, n, want, err)
		}
	}
	first := save("2099-12-07", true)
	count("inbox_outbox", 0)
	publish(first, true)
	publish(save("2099-12-09", false), false)
	count("inbox_publications", 3)
	count("inbox_outbox", 1)
	var lookups int
	dir := inboxDirectory{roster: func(_ context.Context, group string, course int32) ([]string, error) {
		lookups++
		if group != "301" || course != 3 {
			t.Fatalf("unexpected roster %s %d", group, course)
		}
		return []string{"member", "other", "member"}, nil
	}}
	svc := service.New(storage.New(db), time.FixedZone("Vladivostok", 10*3600), nil)
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sink := &inboxSink{fail: true}
	worker := inboxdelivery.Worker{Source: "schedula", Token: "local", DB: pool, Client: sink, Resolve: svc.ChangeAlerts(dir)}
	if ok, err := worker.Next(ctx); err != nil || ok {
		t.Fatalf("sent without batching: %v %v", ok, err)
	}
	due := func() {
		t.Helper()
		if err := db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE target='publication'").Error; err != nil {
			t.Fatal(err)
		}
	}
	due()
	if ok, err := worker.Next(ctx); !ok || err == nil || len(sink.messages) != 1 {
		t.Fatalf("expected interruption: %v %v %v", ok, err, sink.messages)
	}
	second := publish(save("2099-12-16", false), false)
	count("inbox_outbox", 2)
	if err := db.Exec("UPDATE inbox_outbox SET retry_at=now() WHERE attempts>0").Error; err != nil {
		t.Fatal(err)
	}
	sink.fail = false
	if ok, err := worker.Next(ctx); !ok || err != nil || len(sink.messages) != 3 || lookups != 2 {
		t.Fatalf("retry: %v %v %v %d", ok, err, sink.messages, lookups)
	}
	member, teacher := sink.messages[1], sink.messages[2]
	if member.EventKey != sink.messages[0].EventKey || member.EventKey != teacher.EventKey || !member.OccurredAt.AsTime().Equal(sink.messages[0].OccurredAt.AsTime()) ||
		member.RecipientUuid != "member" || teacher.RecipientUuid != "teacher" || member.Period != "2099-12-07" || member.TargetId != "day" ||
		!strings.Contains(member.CurrentSlot, "09.12.2099") || strings.Contains(member.CurrentSlot, "14.12.2099") || !strings.Contains(teacher.CurrentSlot, "14.12.2099") ||
		member.ArchiveAt.AsTime().Format(time.RFC3339) != "2099-12-09T00:45:00Z" || teacher.ArchiveAt.AsTime().Format(time.RFC3339) != "2099-12-14T00:45:00Z" {
		t.Fatal(sink.messages)
	}
	count("inbox_publications", 1)
	cancel := &rpc.EventCancelRequest{EventId: second.Id, Revision: second.Revision, Reason: "private"}
	for range 2 {
		if _, err := client.EventCancel(ctx, signed(cancel, as("publisher"))); err != nil {
			t.Fatal(err)
		}
	}
	count("inbox_outbox", 2)
	due()
	for range 2 {
		if ok, err := worker.Next(ctx); !ok || err != nil {
			t.Fatalf("withdrawn publication: %v %v", ok, err)
		}
	}
	if len(sink.messages) != 4 {
		t.Fatalf("cancelled publication or duplicate: %v", sink.messages)
	}
	removed := sink.messages[3]
	if removed.RecipientUuid != "teacher" || removed.TargetId != "day" || removed.Period != "2099-12-16" ||
		!strings.Contains(removed.CurrentSlot, "отменено") || strings.Contains(removed.CurrentSlot, "private") || removed.ArchiveAt.AsTime().Format(time.RFC3339) != "2099-12-16T00:45:00Z" {
		t.Fatal(removed)
	}
	count("inbox_outbox", 0)
	count("inbox_publications", 0)
}

func TestScheduleReviewRPC(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	saved, err := client.EventSave(ctx, signed(&rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: item.TermId, SubjectId: item.SubjectId, Audiences: item.Audiences,
		Type: en.EventType_EVENT_TYPE_CLASS, InstructorId: "teacher", RoomId: "a",
		Date: "2026-12-07", StartMinute: new(int32(540)), DurationMinutes: 45,
	}}, as("scheduler")))
	if err != nil || len(saved.Msg.Events) != 1 {
		t.Fatalf("save: %v %v", saved, err)
	}
	pub, err := client.EventPublish(ctx, signed(&rpc.EventPublishRequest{Id: saved.Msg.Events[0].Id, Revision: 1}, as("publisher")))
	if err != nil || len(pub.Msg.Events) != 1 {
		t.Fatalf("publish: %v %v", pub, err)
	}
	e := pub.Msg.Events[0]
	dir := inboxDirectory{
		author: service.Actor{ID: "teacher", Teacher: true},
		reviewers: []service.Actor{
			{ID: "teacher", CanReviewChanges: true, CanReviewTransfers: true, Departments: []int32{plannerDepartment}},
			{ID: "kafedra-reviewer", CanReviewTransfers: true, Departments: []int32{plannerDepartment}},
			{ID: "other", CanReviewTransfers: true, ReviewFaculties: []int32{20}},
			{ID: "deanery-reviewer", CanReviewTransfers: true, ReviewFaculties: []int32{10}},
			{ID: "reviewer", CanReviewChanges: true},
		},
		roster: func(context.Context, string, int32) ([]string, error) { return []string{"student"}, nil },
	}
	svc := service.New(storage.New(db), time.UTC, nil)
	resolve := svc.ChangeAlerts(dir)
	for _, approve := range []bool{false, true} {
		req, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			Type: en.ChangeType_CHANGE_TYPE_MOVE, EventId: e.Id, Revision: e.Revision, Date: "2026-12-08", StartMinute: new(int32(600)), Reason: "private",
		}, as("teacher")))
		if err != nil || req.Msg.Change == nil {
			t.Fatalf("request: %v %v", req, err)
		}
		c := req.Msg.Change
		alerts := func(key string) []*notify.PublishRequest {
			t.Helper()
			var keys []string
			if err := db.Table("inbox_outbox").Where("target = ?", c.Id).Pluck("event_key", &keys).Error; err != nil || len(keys) != 1 || keys[0] != key {
				t.Fatalf("queue: %v %v", keys, err)
			}
			messages, err := resolve(ctx, inboxdelivery.Event{Key: key, Target: c.Id})
			if err != nil {
				t.Fatal(err)
			}
			for _, msg := range messages {
				if strings.Contains(msg.CurrentSlot+msg.PreviousSlot, "private") {
					t.Fatal(msg)
				}
			}
			return messages
		}
		for i, reviewer := range []string{"kafedra-reviewer", "deanery-reviewer", "reviewer"} {
			key := fmt.Sprintf("review:%s:%d", c.Id, i)
			msg := alerts(key)
			if len(msg) != 1 || msg[0].RecipientUuid != reviewer || msg[0].TargetId != "requests" || msg[0].Period != "" {
				t.Fatal(msg)
			}
			decided, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: c.Id, ReviewStep: c.ReviewStep, Approve: approve, Decision: "private"}, as(reviewer)))
			if err != nil || decided.Msg.Change == nil {
				t.Fatalf("decision: %v %v", decided, err)
			}
			c = decided.Msg.Change
			if stale, err := resolve(ctx, inboxdelivery.Event{Key: key, Target: c.Id}); err != nil || len(stale) != 0 {
				t.Fatalf("stale review: %v %v", stale, err)
			}
			if !approve {
				break
			}
		}
		result := alerts("change:" + c.Id)
		if !approve {
			if len(result) != 1 || result[0].RecipientUuid != "teacher" || result[0].TargetId != "requests" || !strings.Contains(result[0].CurrentSlot, "Отклонена") {
				t.Fatal(result)
			}
			continue
		}
		if len(result) != 2 || result[0].RecipientUuid != "student" || result[1].RecipientUuid != "teacher" || result[0].TargetId != e.Id ||
			!strings.Contains(result[1].CurrentSlot, "согласована") || strings.Contains(result[0].CurrentSlot, "согласована") ||
			result[0].Period != "2026-12-08" || !strings.Contains(result[0].PreviousSlot, "07.12.2026") || !strings.Contains(result[0].CurrentSlot, "08.12.2026") {
			t.Fatal(result)
		}
	}
}

func TestScheduleDepartmentInboxRPC(t *testing.T) {
	ctx := t.Context()
	db := testDatabase(t)
	client, as, item := plannerFixtureWithDB(t, db, testDirectory{})
	placed, err := client.WorkloadPlace(ctx, signed(&rpc.WorkloadPlaceRequest{
		Day: &rpc.WorkloadDay{
			WorkloadId: item.Id, Revision: item.Revision, DepartmentId: plannerDepartment, Date: item.DateFrom,
			Repeat: &rpc.WorkloadRepeat{DateTo: item.DateTo, Weekday: 1, Recurrence: en.Recurrence_RECURRENCE_EVEN},
		},
		StartMinute: 510, SelectedDates: []string{"2026-12-07", "2026-12-21"}, RequestId: "12345678-1000-4000-8000-000000000003",
	}, as("scheduler")))
	if err != nil || len(placed.Msg.EventIds) != 2 {
		t.Fatalf("place: %v, %v", placed, err)
	}
	svc := service.New(storage.New(db), time.UTC, nil)
	dir := inboxDirectory{
		author:    service.Actor{ID: "head", AssignmentDepartments: []int32{plannerDepartment}},
		reviewers: []service.Actor{{ID: "reviewer", CanReviewChanges: true}, {ID: "head", CanReviewChanges: true}},
		roster: func(context.Context, string, int32) ([]string, error) {
			t.Fatal("draft must not resolve students")
			return nil, nil
		},
	}
	for i, id := range placed.Msg.EventIds {
		request, err := client.ChangeCreate(ctx, signed(&rpc.ChangeCreateRequest{
			Type: en.ChangeType_CHANGE_TYPE_MOVE, RequestingDepartmentId: plannerDepartment,
			EventId: id, Revision: 1, Date: []string{"2026-12-08", "2026-12-22"}[i], StartMinute: new(int32(620)), Reason: "private",
		}, as("head")))
		if err != nil || request.Msg.Change == nil {
			t.Fatalf("request: %v, %v", request, err)
		}
		c := request.Msg.Change
		resolve := svc.ChangeAlerts(dir)
		msg, err := resolve(ctx, inboxdelivery.Event{Key: "review:" + c.Id + ":0", Target: c.Id})
		if err != nil || len(msg) != 1 || msg[0].RecipientUuid != "reviewer" || msg[0].TargetId != "department-requests" {
			t.Fatalf("office: %v %v", msg, err)
		}
		outcome := "Согласована"
		if i == 0 {
			r, err := client.ChangeDecide(ctx, signed(&rpc.ChangeDecideRequest{Id: c.Id, ReviewStep: c.ReviewStep, Approve: true}, as("reviewer")))
			if err != nil || r.Msg.GetChange().GetStatus() != en.ChangeStatus_CHANGE_STATUS_APPROVED {
				t.Fatalf("approve: %v %v", r, err)
			}
		} else {
			outcome = "Автоматически закрыта"
			if _, err := client.WorkloadUnplace(ctx, signed(&rpc.WorkloadUnplaceRequest{EventId: id, Revision: 1}, as("scheduler"))); err != nil {
				t.Fatal(err)
			}
		}
		job := inboxdelivery.Event{Key: "change:" + c.Id, Target: c.Id}
		if err := db.Table("inbox_outbox").Where("event_key = ?", job.Key).Select("target").Take(&job).Error; err != nil {
			t.Fatal(err)
		}
		msg, err = resolve(ctx, job)
		if err != nil || len(msg) != 1 || msg[0].RecipientUuid != "head" || msg[0].TargetId != fmt.Sprintf("transfers:%d", plannerDepartment) || !strings.HasPrefix(msg[0].CurrentSlot, outcome) || strings.Contains(msg[0].CurrentSlot, "private") {
			t.Fatalf("author: %v %v", msg, err)
		}
		revoked := dir
		revoked.author.AssignmentDepartments = nil
		if msg, err := svc.ChangeAlerts(revoked)(ctx, job); err != nil || len(msg) != 0 {
			t.Fatalf("revoked: %v %v", msg, err)
		}
	}
}
