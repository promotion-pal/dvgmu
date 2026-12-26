package grpc_test

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestHomeCalendar(t *testing.T) {
	db := testDatabase(t)
	plannerFixtureWithDB(t, db, testDirectory{})
	svc := service.New(storage.New(db), time.UTC, nil)
	check := func(actor service.Actor, want bool) {
		t.Helper()
		res, err := svc.Schedule(t.Context(), &rpc.ScheduleFetchRequest{Personal: true, CheckPersonalLessons: true}, actor)
		if err != nil || res.HasPersonalLessons != want || len(res.Events) != 0 {
			t.Fatalf("actor %+v: want %v, got %v, %v", actor, want, res, err)
		}
	}
	teacher := service.Actor{Teacher: true, ID: "teacher"}
	student := service.Actor{Student: true, ID: "student", Groups: []string{"301"}}
	check(teacher, false)
	check(student, false)
	day := time.Now().UTC().AddDate(0, 0, 2)
	if day.Weekday() == time.Sunday {
		day = day.AddDate(0, 0, 1)
	}
	if err := db.Exec(`INSERT INTO events(id,revision,status,term_id,subject_id,type,audiences,instructor_id,other_instructors,date,start_minute,duration_minutes,room_id,author_id,created_at,updated_at)
 VALUES ('lesson',1,2,'term','subject',1,'[{"Group":"301"},{"Group":"302","Subgroup":"1"}]','teacher','["second"]',?,540,90,'a','author',now(),now())`, day.Format(time.DateOnly)).Error; err != nil {
		t.Fatal(err)
	}
	check(teacher, true)
	check(student, true)
	check(service.Actor{Teacher: true, ID: "second"}, true)
	check(service.Actor{Student: true, Teacher: true, ID: "other", Groups: student.Groups}, true)
	check(service.Actor{Student: true, Teacher: true, ID: "teacher", Groups: []string{"302"}}, true)
	check(service.Actor{Student: true, ID: "other", Groups: []string{"302"}}, false)
	check(service.Actor{CanEdit: true, ID: "staff"}, false)
	for _, update := range []string{"status=3", "status=1", "status=2,date=date-728"} {
		if err := db.Exec("UPDATE events SET " + update + " WHERE id='lesson'").Error; err != nil {
			t.Fatal(err)
		}
		check(teacher, false)
		check(student, false)
	}
}

func TestHomeCalendarUnassignedSubgroup(t *testing.T) {
	db := testDatabase(t)
	svc := service.New(storage.New(db), time.UTC, nil)
	day := time.Now().UTC().AddDate(0, 0, 2)
	if day.Weekday() == time.Sunday {
		day = day.AddDate(0, 0, 1)
	}
	date := day.Format(time.DateOnly)
	catalog := baseTestCatalog()
	catalog.Terms[0].DateFrom, catalog.Terms[0].DateTo = date, day.AddDate(0, 0, 7).Format(time.DateOnly)
	if err := svc.SaveCatalog(t.Context(), catalog); err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if err := db.Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO events(id,revision,status,term_id,subject_id,type,audiences,date,start_minute,duration_minutes,author_id,created_at,updated_at,expected_attendance,series_id)
 VALUES ('preview',2,1,'term','subject',5,'[{"Group":"301","Subgroup":"1"},{"Group":"301","Subgroup":"2"}]',?,540,90,'author',now(),now(),20,'series')`, date)
	office := service.Actor{CanEdit: true, CanPublish: true}
	rows, err := svc.UnassignedVisibility(t.Context(), &rpc.UnassignedVisibilityFetchRequest{TermId: "term"}, office)
	if err != nil || len(rows.Rows) != 1 || rows.Rows[0].SubgroupLabel != "1, 2" {
		t.Fatalf("group with two subgroups: %v, %v", rows, err)
	}
	if _, err := svc.UpdateUnassignedVisibility(t.Context(), &rpc.UnassignedVisibilityUpdateRequest{TermId: "term",
		Changes: []*rpc.UnassignedVisibilityChange{{EventId: "preview", Group: "301", Revision: 2, Visible: true}},
	}, office); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO subgroup_memberships(student_id,"group",subgroup,date_from,date_to)
 VALUES ('member','301','1',?,?),('expired','301','2',?,?)`, date, date, day.AddDate(0, 0, -2).Format(time.DateOnly), day.AddDate(0, 0, -1).Format(time.DateOnly))
	check := func(id string, wantHome bool, events, transfers int) *rpc.ScheduleFetchResponse {
		t.Helper()
		actor := service.Actor{ID: id, Student: true, Groups: []string{"301"}}
		home, err := svc.Schedule(t.Context(), &rpc.ScheduleFetchRequest{Personal: true, CheckPersonalLessons: true}, actor)
		if err != nil || home.HasPersonalLessons != wantHome || len(home.Events) != 0 {
			t.Fatalf("home for %s: %v, %v", id, home, err)
		}
		view, err := svc.Schedule(t.Context(), &rpc.ScheduleFetchRequest{Personal: true, Filter: &pb.ScheduleFilter{DateFrom: date}}, actor)
		if err != nil || len(view.Events) != events || len(view.Transfers) != transfers {
			t.Fatalf("calendar for %s: %v, %v", id, view, err)
		}
		return view
	}
	check("expired", false, 0, 0)
	check("member", true, 1, 0)
	exec("UPDATE events SET revision=3 WHERE id='preview'")
	check("member", false, 0, 0)
	if _, err := svc.UpdateUnassignedVisibility(t.Context(), &rpc.UnassignedVisibilityUpdateRequest{TermId: "term",
		Changes: []*rpc.UnassignedVisibilityChange{{EventId: "preview", Group: "301", Revision: 3, Visible: true}},
	}, office); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO events(id,revision,status,term_id,subject_id,type,audiences,date,start_minute,duration_minutes,author_id,created_at,updated_at,instructor_id,room_id)
 VALUES ('published',1,2,'term','subject',1,'[{"Group":"301"}]',?,660,90,'author',now(),now(),'teacher','a214')`, date)
	view := check("member", true, 2, 0)
	e := view.Events[0]
	if !e.UnassignedPreview || e.Id != "preview" || e.Revision != 0 || e.SeriesId != "" || e.Details.ExpectedAttendance != 0 ||
		e.Subject.GetName() != catalog.Subjects[0].Name || len(e.Details.Audiences) != 1 || e.Details.Audiences[0].Subgroup != "1" ||
		view.Events[1].Id != "published" || view.Events[1].UnassignedPreview {
		t.Fatalf("personal projection: %v", view.Events)
	}
	exec("INSERT INTO holidays(date,name) VALUES (?, 'Праздник')", date)
	view = check("member", false, 0, 1)
	if view.Transfers[0].Id != "published" || view.Transfers[0].Status != enums.EventStatus_EVENT_STATUS_TRANSFER {
		t.Fatalf("holiday transfers: %v", view)
	}
	exec("UPDATE events SET status=3 WHERE id='published'")
	view = check("member", false, 1, 0)
	if view.Events[0].Id != "published" || view.Events[0].Status != enums.EventStatus_EVENT_STATUS_CANCELLED {
		t.Fatalf("holiday cancellation: %v", view)
	}
}
