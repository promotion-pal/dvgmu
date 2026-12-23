package grpc_test

import (
	"context"
	"fmt"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/seed2026"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	fund "fesmu/contract/facilities/service"
	api "fesmu/contract/facilities/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type autumnDirectory struct {
	api.UnimplementedRoomServiceHandler
}

func (autumnDirectory) SiteFetch(_ context.Context, _ *connect.Request[fund.SiteFetchRequest]) (*connect.Response[fund.SiteFetchResponse], error) {
	return connect.NewResponse(&fund.SiteFetchResponse{CatalogRevision: 2}), nil
}

func (autumnDirectory) RoomChangesFetch(_ context.Context, req *connect.Request[fund.RoomChangesFetchRequest]) (*connect.Response[fund.RoomChangesFetchResponse], error) {
	if req.Msg.AfterRevision < 1 {
		return connect.NewResponse(&fund.RoomChangesFetchResponse{Changes: []*fund.RoomRecord{{Revision: 1}}}), nil
	}
	return connect.NewResponse(&fund.RoomChangesFetchResponse{}), nil
}

func TestAutumn2026Seed(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	_, handler := api.NewRoomServiceHandler(autumnDirectory{})
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	facilities := seed2026.Facilities{URL: server.URL, Token: "test"}
	var groups []service.Group
	for _, faculty := range []int{10, 11, 20, 30, 40} {
		for course := 1; course <= 6; course++ {
			for n := 1; n <= 20; n++ {
				groups = append(groups, service.Group{Code: fmt.Sprintf("%d%d%02d", faculty, course, n), Course: int32(course), Count: 12, Faculty: int32(faculty)})
			}
		}
	}
	if _, err := seed2026.Run(ctx, db, nil, true, facilities); err == nil || !strings.Contains(err.Error(), "MDM") {
		t.Fatalf("missing groups: %v", err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true, facilities, "schedula-2026-2027"); err == nil || !strings.Contains(err.Error(), "архив") {
		t.Fatalf("archive id: %v", err)
	}
	if err := db.Exec("INSERT INTO subjects(id,name,department_id) VALUES ('occupied','Урология',35)").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true, facilities); err == nil || !strings.Contains(err.Error(), "Урология") {
		t.Fatalf("subject conflict: %v", err)
	}
	var terms int64
	if err := db.Table("terms").Count(&terms).Error; err != nil || terms != 0 {
		t.Fatalf("partial import: %d, %v", terms, err)
	}
	if err := db.Exec("UPDATE subjects SET department_id=24 WHERE id='occupied'").Error; err != nil {
		t.Fatal(err)
	}
	for _, set := range []struct {
		site                 string
		department, capacity int
		numbers              string
	}{
		{"ЕВГО", 0, 0, "21,24"},
		{"Корпус №1", 0, 0, "107,111,522"},
		{"Корпус №1", 38, 24, "301,308"},
		{"Корпус №1", 38, 20, "307"},
		{"Корпус №1", 9, 30, "316,323"},
		{"Корпус №1", 0, 32, "330"},
		{"Корпус №1", 34, 14, "332,336,338,341,343,345"},
		{"Корпус №1", 34, 16, "353"},
		{"Корпус №1", 31, 18, "417,421,425"},
		{"Корпус №1", 43, 28, "427"},
		{"Корпус №1", 37, 14, "505"},
		{"Корпус №1", 41, 20, "506"},
		{"Корпус №1", 37, 30, "511,515"},
		{"Корпус №1", 0, 76, "512"},
		{"Корпус №1", 44, 40, "519"},
		{"Корпус №1", 44, 30, "523"},
		{"Корпус №1", 0, 188, "зал 1"},
		{"Корпус №1", 0, 220, "зал 2"},
		{"Корпус №2", 20, 18, "218"},
		{"Корпус №2", 42, 28, "303,404"},
		{"Корпус №2", 38, 15, "304"},
		{"Корпус №2", 38, 12, "306"},
		{"Корпус №2", 42, 22, "307"},
		{"Корпус №2", 42, 13, "308"},
		{"Корпус №2", 42, 15, "313"},
		{"Корпус №2", 42, 14, "405"},
		{"Корпус №2", 42, 21, "406"},
		{"Корпус №2", 42, 16, "408"},
		{"Корпус №2", 0, 160, "зал 3"},
		{"Корпус №3", 39, 24, "103,115"},
		{"Корпус №3", 0, 18, "11"},
		{"Корпус №3", 39, 30, "112,114"},
		{"Корпус №3", 39, 16, "118"},
		{"Корпус №3", 32, 22, "202"},
		{"Корпус №3", 0, 36, "211"},
		{"Корпус №3", 0, 0, "213"},
		{"Корпус №3", 45, 20, "306"},
		{"Корпус №3", 32, 18, "309,416,419"},
		{"Корпус №3", 45, 18, "310,311,319"},
		{"Корпус №3", 32, 16, "401,402,404,421"},
		{"Корпус №3", 0, 100, "зал 4"},
		{"Корпус №3", 0, 76, "зал 5"},
		{"Общежитие №4", 17, 15, "1,2,3"},
		{"Общежитие №4", 17, 30, "4"},
		{"Учебный центр", 0, 70, "зал 11"},
	} {
		if err := db.Exec("INSERT INTO sites(id,name,address,directory_revision,directory_pending) VALUES (?,?, 'test',1,false) ON CONFLICT DO NOTHING", set.site, set.site).Error; err != nil {
			t.Fatal(err)
		}
		for _, number := range strings.Split(set.numbers, ",") {
			id := set.site + "-" + number
			name := "Аудитория " + number
			if strings.HasPrefix(number, "зал ") {
				name = "ЗАЛ №" + strings.TrimPrefix(number, "зал ") + " Именной"
				number = ""
			}
			if err := db.Exec("INSERT INTO rooms(id,site_id,name,room_number,capacity,opens_at,closes_at,directory_revision,directory_pending) VALUES (?,?,?,?,?,420,1320,1,false)", id, set.site, name, number, set.capacity).Error; err != nil {
				t.Fatal(err)
			}
			if set.department == 0 {
				if number == "" {
					facilities.LectureHallIDs = append(facilities.LectureHallIDs, id)
				}
			} else if err := db.Exec("INSERT INTO department_rooms(department_id,room_id) VALUES (?,?)", set.department, id).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := seed2026.Run(ctx, db, groups, false, facilities); err == nil || !strings.Contains(err.Error(), "синхронизац") {
		t.Fatalf("uninitialized projection: %v", err)
	}
	for _, v := range [][2]int{{1, 1}, {0, 2}, {1, 2}} {
		if err := db.Exec("UPDATE room_directory_cursor SET legacy_imported=true, revision=?,site_catalog_revision=?", v[0], v[1]).Error; err != nil {
			t.Fatal(err)
		}
		if v[0] == 0 || v[1] == 1 {
			if _, err := seed2026.Run(ctx, db, groups, false, facilities); err == nil || !strings.Contains(err.Error(), "изменился") {
				t.Fatalf("stale projection %v: %v", v, err)
			}
		}
	}
	if err := db.Exec("INSERT INTO bookings(id,room_id,date,start_minute,duration_minutes,title) VALUES ('busy','Корпус №3-402','2026-10-02',770,5,'test'),('busy-shared','Корпус №1-519','2026-10-07',885,1,'test')").Error; err != nil {
		t.Fatal(err)
	}
	report, err := seed2026.Run(ctx, db, groups, false, facilities)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("preview: %d events, %d rooms, %d shared for %d positions, %d conflicts", report.Events, report.Events-report.NoRoom, report.SharedEvents, report.SharedPositions, len(report.RoomConflicts))
	for _, table := range []string{"terms", "holidays", "workload_items", "cycles", "events", "workload_charges"} {
		var n int64
		if err := db.Table(table).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("preview changed %s: %d, %v", table, n, err)
		}
	}
	saved, err := seed2026.Run(ctx, db, groups, true, facilities)
	if err != nil || !reflect.DeepEqual(saved, report) || saved.Groups != 231 || saved.Subjects != 178 || saved.Items != 3533 || saved.Cycles != 964 ||
		saved.Events != 29299 || saved.SeptemberHours != 20474 || saved.PlannedHours != 119292 ||
		saved.SeptemberEvents != 5941 || saved.UnplacedHours != 129 || saved.NoTeacher != saved.Events || saved.Candidates != 4144 || saved.SharedCandidates != 790 || saved.SharedEvents != 653 || saved.SharedPositions != 1312 ||
		saved.NoRoom != saved.Events-3905 || len(saved.RoomConflicts) != 239 || !strings.Contains(strings.Join(saved.RoomConflicts, " "), "X31") {
		t.Fatalf("apply: %d events, %d rooms, %d shared for %d positions, %d conflicts: %v", saved.Events, saved.Events-saved.NoRoom, saved.SharedEvents, saved.SharedPositions, len(saved.RoomConflicts), err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true, facilities); err == nil || !strings.Contains(err.Error(), "повторная") {
		t.Fatalf("repeat: %v", err)
	}
	var n int64
	if err := db.Raw(`SELECT count(*) FROM events e
		JOIN rooms r ON r.id=e.room_id
		LEFT JOIN department_rooms dr ON dr.room_id=r.id
		WHERE e.expected_attendance > r.capacity
		   OR (e.lecture_hall_assigned AND (dr.department_id IS NOT NULL OR r.id NOT IN ?))
		   OR (NOT e.lecture_hall_assigned AND (dr.department_id IS DISTINCT FROM e.department_id OR r.id IN ?))`,
		facilities.LectureHallIDs, facilities.LectureHallIDs).Scan(&n).Error; err != nil || n != 0 {
		t.Fatalf("unsuitable rooms: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT 1 FROM events WHERE cycle_id IS NULL
		GROUP BY department_id,subject_id,type,audiences,extract(isodow FROM date),start_minute,duration_minutes
		HAVING count(DISTINCT coalesce(series_id,id)) <> 1
	) split`).Scan(&n).Error; err != nil || n != 0 {
		t.Fatalf("weekly series split by room: %d %v", n, err)
	}
	if err := db.Table("events").Where("date < '2026-10-01' AND room_id IS NULL AND instructor_id='' AND status=1 AND department_id>0").Count(&n).Error; err != nil || n != 5941 {
		t.Fatalf("September drafts: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT series_id FROM events WHERE cycle_id IS NULL AND series_id IS NOT NULL GROUP BY series_id
		HAVING count(*) < 2 OR count(DISTINCT date) <> count(*)
		   OR count(DISTINCT (extract(isodow FROM date),start_minute,duration_minutes,subject_id,type,department_id,audiences,recurrence)) <> 1
		   OR min(recurrence) <> CASE
		       WHEN bool_and(((date - date '2026-08-31') / 7) % 2 = 0) THEN 2
		       WHEN bool_and(((date - date '2026-08-31') / 7) % 2 = 1) THEN 3
		       ELSE 1 END
	) broken`).Scan(&n).Error; err != nil || n != 0 {
		t.Fatalf("invalid imported series: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT series_id FROM events WHERE department_id=30 AND start_minute=480 AND audiences->0->>'Group'='20203'
		GROUP BY series_id HAVING count(*)=18 AND min(date)='2026-09-02' AND max(date)='2027-01-13'
		AND series_id IS NOT NULL AND min(recurrence)=1
	) biochemistry`).Scan(&n).Error; err != nil || n != 1 {
		t.Fatalf("split September series: %d %v", n, err)
	}
	if err := db.Table("events").Where(`series_id IS NULL AND recurrence=0 AND room_id IS NULL AND
		date='2027-01-16' AND start_minute=640 AND department_id=30 AND audiences->0->>'Group'='20203'`).Count(&n).Error; err != nil || n != 1 {
		t.Fatalf("single extra lesson: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT date, start_minute, a->>'Group' FROM events CROSS JOIN LATERAL jsonb_array_elements(audiences) a
		GROUP BY 1,2,3 HAVING count(*)>1
	) duplicates`).Scan(&n).Error; err != nil || n != 0 {
		t.Fatalf("duplicate group dates: %d %v", n, err)
	}
	if err := db.Raw("SELECT count(*) FROM events e JOIN workload_charges ch ON ch.event_id=e.id WHERE room_id='Корпус №1-519' AND date='2026-10-14' AND start_minute=885 AND expected_attendance=24 AND jsonb_array_length(e.audiences)=2").Scan(&n).Error; err != nil || n != 2 {
		t.Fatalf("joint event charges: %d %v", n, err)
	}
	if err := db.Table("events").Where("date='2026-10-07' AND start_minute=885 AND department_id=44 AND room_id IS NULL AND jsonb_array_length(audiences)=1 AND audiences->0->>'Group' IN ('10101','10102')").Count(&n).Error; err != nil || n != 2 {
		t.Fatalf("occupied shared room: %d %v", n, err)
	}
	if err := db.Table("events").Where("room_id=? AND date=? AND start_minute=770 AND NOT lecture_hall_assigned", "Корпус №3-402", "2026-10-09").Count(&n).Error; err != nil || n != 1 {
		t.Fatalf("room not assigned: %d %v", n, err)
	}
	svc := service.New(storage.New(db), time.UTC, func(context.Context) ([]service.Group, error) { return groups, nil })
	var members []*rpc.WorkloadRef
	if err := db.Raw(`SELECT id, revision FROM events WHERE series_id=(
  SELECT series_id FROM events WHERE date='2026-09-04' AND start_minute=770 AND department_id=32 AND audiences->0->>'Group'='10101'
 ) AND date < '2026-10-01' ORDER BY date`).Scan(&members).Error; err != nil || len(members) != 4 {
		t.Fatalf("September class series: %v %v", members, err)
	}
	assign := &rpc.DepartmentAssignRequest{Board: &rpc.DepartmentBoardFetchRequest{
		TermId: "schedula-2026-2027", DepartmentId: 32, MinBreak: 5,
		SelectedDates: []string{"2026-09-04", "2026-09-11", "2026-09-18", "2026-09-25"},
	}, Members: members, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "Корпус №3-402"}}
	if _, err := svc.AssignDepartment(ctx, assign, nil); err != nil {
		t.Fatal(err)
	}
	for _, m := range members {
		m.Revision++
	}
	assign.Resource = &rpc.DepartmentAssignRequest_InstructorId{InstructorId: "teacher"}
	if _, err := svc.AssignDepartment(ctx, assign, []*pb.Instructor{{Id: "teacher", Name: "Преподаватель"}}); err != nil {
		t.Fatal(err)
	}
	if err := db.Table("events").Where("instructor_id='teacher' AND room_id='Корпус №3-402' AND date < '2026-10-01' AND status=1").Count(&n).Error; err != nil || n != 4 {
		t.Fatalf("September assignment: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM events WHERE series_id=(SELECT series_id FROM events WHERE id=?)
		AND revision=1 AND instructor_id='' AND ((date='2026-10-02' AND room_id IS NULL)
		OR (date='2026-10-09' AND room_id='Корпус №3-402'))`, members[0].Id).Scan(&n).Error; err != nil || n != 2 {
		t.Fatalf("October assignments in September series: %d %v", n, err)
	}
	var workloads []*rpc.WorkloadRef
	if err := db.Raw(`SELECT w.id, w.revision FROM events e JOIN workload_charges ch ON ch.event_id=e.id JOIN workload_items w ON w.id=ch.workload_id WHERE e.room_id='Корпус №1-519' AND e.date='2026-10-14' AND e.start_minute=885`).Scan(&workloads).Error; err != nil || len(workloads) != 2 {
		t.Fatalf("shared workloads: %v %v", workloads, err)
	}
	_, err = svc.PlaceWorkload(ctx, &rpc.WorkloadPlaceRequest{RequestId: "aaaabbbb-cccc-4ddd-8eee-000000000001", StartMinute: 510,
		Day: &rpc.WorkloadDay{WorkloadId: workloads[0].Id, Revision: workloads[0].Revision, AdditionalWorkloads: workloads[1:], DepartmentId: 44, Date: "2026-10-14", Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: 3, DateTo: "2026-10-14"}}, SelectedDates: []string{"2026-10-14"}}, service.Actor{ID: "regular", CanEdit: true})
	if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "общей лекции") {
		t.Fatalf("ordinary placement should reject combined practice: %v", err)
	}
	input := &rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: "2026-10-05", DateTo: "2026-10-05", Group: "10401"}, IncludeDrafts: true}
	view, err := svc.Schedule(ctx, input, service.Actor{CanEdit: true})
	if err != nil || len(view.Events) != 1 || view.Events[0].Details.ExpectedAttendance != 12 || view.Events[0].Details.GetStartMinute() != 540 || view.Events[0].Details.DurationMinutes != 300 {
		t.Fatalf("cycle calendar: %v, %v", view, err)
	}
	input.Filter = &pb.ScheduleFilter{DateFrom: "2026-10-13", DateTo: "2026-10-13", Group: "10101"}
	view, err = svc.Schedule(ctx, input, service.Actor{CanEdit: true})
	if err != nil || len(view.Events) != 3 || len(view.Events[0].Details.Audiences) != 10 || view.Events[0].Details.ExpectedAttendance != 120 || view.Events[0].GetRoom().GetId() != "Корпус №2-зал 3" {
		t.Fatalf("shared lecture: %v, %v", view, err)
	}
	input.ByGroup = true
	public, err := svc.Schedule(ctx, input, service.Actor{})
	if err != nil || len(public.Events) != 0 {
		t.Fatalf("draft visible: %v, %v", public, err)
	}
	t.Run("fully placed lectures by group", func(t *testing.T) {
		if err := db.Raw(`SELECT count(*) FROM (
			SELECT subject_id, audiences FROM workload_items WHERE type=1 GROUP BY subject_id, audiences
			HAVING count(*)=1 AND jsonb_array_length(audiences)=1
		) unique_groups`).Scan(&n).Error; err != nil || n != 1132 {
			t.Fatalf("unique lecture groups: %d %v", n, err)
		}
		if err := db.Raw(`SELECT count(*) FROM (
			SELECT e.id FROM events e JOIN workload_charges ch ON ch.event_id=e.id
			WHERE e.type=1 GROUP BY e.id HAVING count(*)=jsonb_array_length(e.audiences)
		) charged`).Scan(&n).Error; err != nil || n != 1427 {
			t.Fatalf("lecture dates charged per group: %d %v", n, err)
		}
		anchor := view.Events[0]
		store := storage.New(db)
		rows, err := store.WorkloadsForEvent(ctx, anchor.Id)
		if err != nil || len(rows) != 10 {
			t.Fatalf("chemistry loads: %d %v", len(rows), err)
		}
		var refs []*rpc.WorkloadRef
		for _, row := range rows {
			if len(row.Audiences) != 1 || row.PlannedHours != 12 || row.DraftHours != 12 {
				t.Fatalf("fully placed chemistry: %+v", row)
			}
			refs = append(refs, &rpc.WorkloadRef{Id: row.ID, Revision: row.Revision})
		}
		actor := service.Actor{ID: "regular", CanEdit: true}
		if _, err := svc.UnplaceGroupWeek(ctx, &rpc.GroupWeekUnplaceRequest{EventId: anchor.Id, Revision: anchor.Revision}, actor); err != nil {
			t.Fatal(err)
		}
		check := func(placed int) {
			t.Helper()
			for i, ref := range refs {
				row, err := store.WorkloadByID(ctx, ref.Id)
				var want int32
				if i < placed {
					want = 2
				}
				if err != nil || row.PlannedHours != 12 || row.DraftHours != want {
					t.Fatalf("group %d: %+v %v", i, row, err)
				}
			}
		}
		check(0)
		for i, selected := range [][]*rpc.WorkloadRef{refs[:1], refs} {
			ids, err := svc.PlaceWorkload(ctx, &rpc.WorkloadPlaceRequest{
				RequestId: fmt.Sprintf("aaaabbbb-cccc-4ddd-8eee-00000000003%d", i),
				Day: &rpc.WorkloadDay{WorkloadId: selected[0].Id, Revision: selected[0].Revision, AdditionalWorkloads: selected[1:], DepartmentId: 42, Date: "2026-10-13",
					Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: 2, DateTo: "2026-10-13"}},
				StartMinute: 510, SelectedDates: []string{"2026-10-13"},
			}, actor)
			if err != nil || len(ids) != 1 {
				t.Fatalf("chemistry placement: %v %v", ids, err)
			}
			check(len(selected))
			if err := svc.UnplaceWorkload(ctx, &rpc.WorkloadUnplaceRequest{EventId: ids[0], Revision: 1}); err != nil {
				t.Fatal(err)
			}
			check(0)
		}
	})
	t.Run("one date from a lecture with multiple source rows", func(t *testing.T) {
		var event rpc.WorkloadRef
		if err := db.Raw(`SELECT e.id,e.revision FROM events e JOIN subjects s ON s.id=e.subject_id
			WHERE e.type=1 AND s.name='Командная работа и лидерство' AND e.date='2026-09-03'
			AND e.audiences->0->>'Group'='30201'`).Scan(&event).Error; err != nil || event.Id == "" {
			t.Fatalf("September lecture: %s %v", event.Id, err)
		}
		store := storage.New(db)
		rows, err := store.WorkloadsForEvent(ctx, event.Id)
		if err != nil || len(rows) != 8 {
			t.Fatalf("lecture loads: %d %v", len(rows), err)
		}
		if err := svc.UnplaceWorkload(ctx, &rpc.WorkloadUnplaceRequest{EventId: event.Id, Revision: event.Revision}); err != nil {
			t.Fatal(err)
		}
		for _, before := range rows {
			after, err := store.WorkloadByID(ctx, before.ID)
			if err != nil || before.PlannedHours != 6 || before.DraftHours != 6 || after.PlannedHours != 6 || after.DraftHours != 4 {
				t.Fatalf("November hours after removing September: %+v %v", after, err)
			}
		}
	})
	t.Run("remaining lecture by group", func(t *testing.T) {
		var refs []*rpc.WorkloadRef
		if err := db.Raw(`SELECT w.id, w.revision FROM workload_items w JOIN subjects s ON s.id=w.subject_id
			WHERE s.name='Механика, электричество' AND w.type=1 ORDER BY w.audiences->0->>'Group'`).Scan(&refs).Error; err != nil || len(refs) != 2 {
			t.Fatalf("lecture loads: %v %v", refs, err)
		}
		if err := db.Raw(`SELECT count(*) FROM (
			SELECT event_id FROM workload_charges WHERE workload_id IN (?,?) GROUP BY event_id HAVING count(*)=2
		) together`, refs[0].Id, refs[1].Id).Scan(&n).Error; err != nil || n != 9 {
			t.Fatalf("joint lecture dates: %d %v", n, err)
		}
		check := func(first, second int32) {
			t.Helper()
			for i, want := range []int32{first, second} {
				row, err := storage.New(db).WorkloadByID(ctx, refs[i].Id)
				if err != nil || len(row.Audiences) != 1 || row.Audiences[0].Group != fmt.Sprint(11101+i) || row.PlannedHours != 20 || row.DraftHours != want {
					t.Fatalf("group %d: %+v %v", 11101+i, row, err)
				}
			}
		}
		check(18, 18)
		for i, selected := range [][]*rpc.WorkloadRef{refs[:1], refs[1:], refs} {
			ids, err := svc.PlaceWorkload(ctx, &rpc.WorkloadPlaceRequest{
				RequestId: fmt.Sprintf("aaaabbbb-cccc-4ddd-8eee-00000000001%d", i),
				Day: &rpc.WorkloadDay{
					WorkloadId: selected[0].Id, Revision: selected[0].Revision, AdditionalWorkloads: selected[1:],
					DepartmentId: 39, Date: "2026-12-10",
					Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: 4, DateTo: "2026-12-10"},
				}, StartMinute: 995, SelectedDates: []string{"2026-12-10"},
			}, service.Actor{ID: "regular", CanEdit: true})
			if err != nil || len(ids) != 1 {
				t.Fatalf("selection %d: %v %v", i, ids, err)
			}
			check([]int32{20, 18, 20}[i], []int32{18, 20, 20}[i])
			if err := svc.UnplaceWorkload(ctx, &rpc.WorkloadUnplaceRequest{EventId: ids[0], Revision: 1, Series: true}); err != nil {
				t.Fatal(err)
			}
			check(18, 18)
		}
	})
}

func TestFixedCycleReplan(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	svc := service.New(storage.New(db), time.UTC, func(context.Context) ([]service.Group, error) {
		return []service.Group{{Code: "10401", Course: 4, Count: 12}}, nil
	})
	catalog := baseTestCatalog()
	catalog.Subjects[0].DepartmentId = plannerDepartment
	if err := svc.SaveCatalog(ctx, catalog); err != nil {
		t.Fatal(err)
	}
	item, err := svc.SaveWorkload(ctx, &rpc.WorkloadItem{
		TermId: "term", SubjectId: "subject", Type: enums.EventType_EVENT_TYPE_CYCLE, DepartmentId: plannerDepartment,
		Audiences: []*pb.Audience{{Group: "10401", Course: 4}}, PlannedHours: 10, HoursPerClass: 6,
	})
	if err != nil {
		t.Fatal(err)
	}
	actor := service.Actor{ID: "office", CanEdit: true}
	req := &rpc.CyclePlanRequest{TermId: "term", Workload: []*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}},
		Schedule: &rpc.CycleSchedule{Date: "2026-10-14", StartMinute: 540, HoursPerDay: 6,
			Overrides: []*rpc.CycleTiming{{Date: "2026-10-14", Hours: new(int32(4))}}},
	}
	if err := svc.PlanCyclesWithDuration(ctx, req, actor, 300); err != nil {
		t.Fatal(err)
	}
	check := func(first, second int32) *rpc.WorkloadRef {
		t.Helper()
		view, err := svc.Cycles(ctx, &rpc.CyclesFetchRequest{TermId: "term"}, actor, nil)
		if err != nil || len(view.Cycles) != 1 {
			t.Fatalf("cycles: %v, %v", view, err)
		}
		c := view.Cycles[0]
		if len(c.Days) != 2 || len(c.Schedule.Overrides) != 2 || c.Workload.DraftHours != 10 {
			t.Fatalf("cycle balance: %v", c)
		}
		for i, h := range []int32{first, second} {
			e := c.Days[i].Event
			if e.Details.GetStartMinute() != 540 || e.Details.DurationMinutes != 300 || c.Schedule.Overrides[i].GetHours() != h {
				t.Fatalf("timing for day %d: %v", i, c)
			}
			placement, err := storage.New(db).PlacementByEvent(ctx, e.Id)
			if err != nil || placement.Hours != h {
				t.Fatalf("charge for day %d: %v, %v", i, placement, err)
			}
		}
		return &rpc.WorkloadRef{Id: c.Id, Revision: c.Revision}
	}
	req.Workload = nil
	req.Cycle = check(4, 6)
	req.Schedule.Overrides = nil
	req.Schedule.StartMinute = 17*60 + 1
	if err := svc.PlanCycles(ctx, req, actor); err == nil {
		t.Fatal("cycle extending past 22:00 was accepted")
	}
	req.Schedule.StartMinute = 540
	if err := svc.PlanCycles(ctx, req, actor); err != nil {
		t.Fatal(err)
	}
	req.Cycle = check(6, 4)
	req.Schedule = nil
	req.Remove = true
	if err := svc.PlanCycles(ctx, req, actor); err != nil {
		t.Fatal(err)
	}
	row, err := storage.New(db).WorkloadByID(ctx, item.Id)
	if err != nil || row.DraftHours != 0 || row.PlannedHours != 10 {
		t.Fatalf("unplace: %v, %v", row, err)
	}
}
