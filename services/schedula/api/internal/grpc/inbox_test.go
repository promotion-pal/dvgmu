package grpc_test

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/schedula/entity"
	en "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type inboxDirectory struct {
	roster    func(context.Context, string, int32) ([]string, error)
	reviewers []service.Actor
	author    service.Actor
}

func (d inboxDirectory) Roster(ctx context.Context, group string, course int32) ([]string, error) {
	return d.roster(ctx, group, course)
}

func (d inboxDirectory) Instructors(_ context.Context, ids []string) ([]string, error) {
	return ids, nil
}

func (d inboxDirectory) Reviewers(context.Context, models.ChangeReviewStep) ([]service.Actor, error) {
	return d.reviewers, nil
}

func (d inboxDirectory) Author(context.Context, string) (service.Actor, error) {
	return d.author, nil
}

func TestScheduleInbox(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	svc := service.New(storage.New(db), time.UTC, nil)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	before := models.Event{Date: &day, StartMinute: new(int32(600)), DurationMinutes: 45, RoomID: new("r"), Room: models.Room{Name: "101"},
		InstructorID: "old", Audiences: []models.Audience{{Group: "101", Course: 1, Subgroup: "A"}}, Status: en.EventStatus_EVENT_STATUS_PUBLISHED}
	after := before
	after.InstructorID = "new"
	after.OtherInstructors = []string{"author", "old"}
	change := models.Change{ID: "change", Before: before, After: after, AuthorID: "author", SubmittedAt: day, Reason: "private",
		Type: en.ChangeType_CHANGE_TYPE_INSTRUCTOR, Status: en.ChangeStatus_CHANGE_STATUS_PENDING}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(db.Exec(`INSERT INTO subgroup_memberships(student_id,"group",subgroup,date_from,date_to)
 VALUES ('member','101','A','2026-09-01','2026-12-30'),('other','101','B','2026-09-01','2026-12-30'),
 ('expired','101','A','2026-09-01','2026-10-01')`).Error)
	must(svc.SaveCatalog(ctx, &pb.Catalog{
		Terms:    []*pb.Term{{Id: "term", Name: "Семестр", DateFrom: "2026-09-01", DateTo: "2026-12-31"}},
		Subjects: []*pb.Subject{{Id: "subject", Name: "Практикум"}},
		Sites:    []*pb.Site{{Id: "site", Name: "Корпус", Address: "Адрес"}},
		Rooms:    []*pb.Room{{Id: "r", Name: "101", Site: &pb.Site{Id: "site"}, Capacity: 40, OpensAt: 480, ClosesAt: 1080}},
	}))
	saved, err := svc.Save(ctx, &rpc.EventSaveRequest{Details: &pb.EventInput{
		TermId: "term", SubjectId: "subject", Type: en.EventType_EVENT_TYPE_LAB, Audiences: []*pb.Audience{{Group: "101", Course: 1, Subgroup: "A"}}, InstructorId: "old", RoomId: "r",
		Date: "2026-12-01", StartMinute: before.StartMinute, DurationMinutes: 45,
	}}, service.Actor{ID: "admin", CanEdit: true})
	must(err)
	change.EventID = &saved[0].Id
	change.EventRevision = saved[0].Revision
	change.After.ID, change.After.Revision = saved[0].Id, saved[0].Revision+1
	must(db.Create(&change).Error)
	var count int64
	must(db.Table("inbox_outbox").Where("event_key = 'review:change:0'").Count(&count).Error)
	if count != 1 {
		t.Fatal("missing review job")
	}
	resolve := svc.ChangeAlerts(inboxDirectory{})
	job := inboxdelivery.Event{Key: "change:change", Target: "change"}
	premature, err := resolve(ctx, job)
	must(err)
	if len(premature) != 0 {
		t.Fatal("sent before approval")
	}
	must(db.Exec("UPDATE events SET status=2, revision=revision+1 WHERE id=?", saved[0].Id).Error)
	must(db.Exec("UPDATE changes SET status=2,reviewer_id='reviewer',decided_at=now() WHERE id='change'").Error)
	must(db.Table("inbox_outbox").Where("target = 'change'").Count(&count).Error)
	if count != 1 {
		t.Fatal("missing approved change")
	}
	alerts, err := svc.ChangeAlerts(inboxDirectory{author: service.Actor{ID: "author", Teacher: true}, roster: func(_ context.Context, group string, course int32) ([]string, error) {
		if group != "101" || course != 1 {
			t.Fatal("wrong cohort")
		}
		return []string{"member", "other", "expired"}, nil
	}})(ctx, job)
	must(err)
	var got []string
	for _, a := range alerts {
		got = append(got, a.RecipientUuid)
		if strings.Contains(a.CurrentSlot, "Заявка согласована") != (a.RecipientUuid == "author") {
			t.Fatal("only author should see decision", a)
		}
		if !a.ArchiveAt.AsTime().Equal(day.Add(645*time.Minute)) || a.TargetId != saved[0].Id || a.Period != "2026-12-01" || strings.Contains(a.CurrentSlot+a.PreviousSlot, "private") || !strings.Contains(a.CurrentSlot, "Замена преподавателя") || !strings.Contains(a.PreviousSlot, "01.12.2026 10:00–10:45 101") {
			t.Fatal(a)
		}
	}
	if !slices.Equal(got, []string{"author", "member", "new", "old"}) {
		t.Fatal(got)
	}
}
