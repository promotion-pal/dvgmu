package grpc_test

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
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
