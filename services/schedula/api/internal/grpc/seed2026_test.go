package grpc_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/seed2026"
	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestAutumn2026Seed(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	var groups []service.Group
	for _, faculty := range []int{10, 11, 20, 30, 40} {
		for course := 1; course <= 6; course++ {
			for n := 1; n <= 20; n++ {
				code := fmt.Sprintf("%d%d%02d", faculty, course, n)
				if code == "10503" {
					groups = append(groups, service.Group{Code: code, Course: 5, Count: 10, Faculty: 10}, service.Group{Code: code, Course: 5, Count: 1, Faculty: 11})
					continue
				}
				groups = append(groups, service.Group{Code: code, Course: int32(course), Count: 12, Faculty: int32(faculty)})
			}
		}
	}
	if _, err := seed2026.Run(ctx, db, nil, true); err == nil || !strings.Contains(err.Error(), "MDM") {
		t.Fatalf("missing groups: %v", err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true, "schedula-2026-2027"); err == nil || !strings.Contains(err.Error(), "архив") {
		t.Fatalf("archive id: %v", err)
	}
	if err := db.Exec("INSERT INTO subjects(id,name,department_id) VALUES ('occupied','Урология',35)").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true); err == nil || !strings.Contains(err.Error(), "Урология") {
		t.Fatalf("subject conflict: %v", err)
	}
	var terms int64
	if err := db.Table("terms").Count(&terms).Error; err != nil || terms != 0 {
		t.Fatalf("partial import: %d, %v", terms, err)
	}
	if err := db.Exec("UPDATE subjects SET department_id=24, name='урология' WHERE id='occupied'").Error; err != nil {
		t.Fatal(err)
	}
	report, err := seed2026.Run(ctx, db, groups, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"terms", "holidays", "workload_items", "cycles", "events", "workload_charges"} {
		var n int64
		if err := db.Table(table).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("preview changed %s: %d, %v", table, n, err)
		}
	}
	if err := db.Exec(`INSERT INTO sites(id,name,address) VALUES ('site','Корпус №3','test');
		INSERT INTO rooms(id,site_id,name,room_number,capacity,opens_at,closes_at) VALUES ('room','site','Аудитория 402','402',16,420,1320);
		INSERT INTO department_rooms(department_id,room_id) VALUES (32,'room')`).Error; err != nil {
		t.Fatal(err)
	}
	saved, err := seed2026.Run(ctx, db, groups, true)
	if err != nil || saved != report || saved.Groups != 231 || saved.Subjects != 178 || saved.Items != 3533 || saved.Cycles != 616 ||
		saved.Events != 27165 || saved.SeptemberHours != 20474 || saved.PlannedHours != 119292 ||
		saved.SeptemberEvents != 5941 || saved.UnplacedHours != 129 || saved.NoTeacher != saved.Events || saved.NoRoom != saved.Events {
		t.Fatalf("preview: %+v, apply: %+v, error: %v", report, saved, err)
	}
	if _, err := seed2026.Run(ctx, db, groups, true); err == nil || !strings.Contains(err.Error(), "повторная") {
		t.Fatalf("repeat: %v", err)
	}
	var n int64
	if err := db.Raw(`SELECT count(*) FROM events WHERE audiences @> '[{"Group":"10503"}]'
		AND expected_attendance=11+12*(jsonb_array_length(audiences)-1)`).Scan(&n).Error; err != nil || n != 83 {
		t.Fatalf("mixed group attendance: %d %v", n, err)
	}
	if err := db.Table("events").Where(`status<>1 OR room_id IS NOT NULL OR lecture_hall_assigned OR instructor_id<>''
		OR other_instructors IS NOT NULL OR shared_resources IS NOT NULL`).Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("unexpected resource or publication: %d %v", n, err)
	}
	if err := db.Table("inbox_outbox").Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("seed queued notifications: %d %v", n, err)
	}
	if err := db.Table("event_rooms").Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("unexpected additional rooms: %d %v", n, err)
	}
	if err := db.Table("rooms").Where("id NOT IN ('schedula-remote', 'room')").Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("unexpected physical rooms: %d %v", n, err)
	}
	if err := db.Raw("SELECT count(DISTINCT series_id) FROM events WHERE cycle_id IS NULL").Scan(&n).Error; err != nil || n != 1619 {
		t.Fatalf("weekly series: %d %v", n, err)
	}
	if err := db.Table("workload_charges").Count(&n).Error; err != nil || n != 37343 {
		t.Fatalf("workload charges: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT 1 FROM events e JOIN workload_placements p ON p.event_id=e.id
		HAVING sum(jsonb_array_length(e.audiences))=38353 AND sum(p.hours)=89181
			AND sum(p.hours*jsonb_array_length(e.audiences))=123671
			AND count(*) FILTER (WHERE e.cycle_id IS NOT NULL AND jsonb_array_length(e.audiences)=2)=2793
	) totals`).Scan(&n).Error; err != nil || n != 1 {
		t.Fatalf("group days or academic hours changed: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM (
		SELECT 1 FROM events WHERE cycle_id IS NULL
		GROUP BY department_id,subject_id,type,audiences,extract(isodow FROM date),start_minute,duration_minutes
		HAVING count(DISTINCT coalesce(series_id,id)) <> 1
	) split`).Scan(&n).Error; err != nil || n != 0 {
		t.Fatalf("split weekly series: %d %v", n, err)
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
	svc := service.New(storage.New(db), time.UTC, func(context.Context) ([]service.Group, error) { return groups, nil })
	if err := svc.PlaceImportedWorkload(ctx, &rpc.WorkloadPlaceRequest{
		RoomId: "room", Day: &rpc.WorkloadDay{DepartmentId: 32},
	}, service.Actor{ID: "seed", CanEdit: true}); connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "не назначает аудитории") {
		t.Fatalf("import should reject an explicit room: %v", err)
	}
	var members []*rpc.WorkloadRef
	if err := db.Raw(`SELECT id, revision FROM events WHERE series_id=(
  SELECT series_id FROM events WHERE date='2026-09-04' AND start_minute=770 AND department_id=32 AND audiences->0->>'Group'='10101'
 ) AND date < '2026-10-01' ORDER BY date`).Scan(&members).Error; err != nil || len(members) != 4 {
		t.Fatalf("September class series: %v %v", members, err)
	}
	assign := &rpc.DepartmentAssignRequest{Board: &rpc.DepartmentBoardFetchRequest{
		TermId: "schedula-2026-2027", DepartmentId: 32, MinBreak: 5,
		SelectedDates: []string{"2026-09-04", "2026-09-11", "2026-09-18", "2026-09-25"},
	}, Members: members, Resource: &rpc.DepartmentAssignRequest_RoomId{RoomId: "room"}}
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
	if err := db.Table("events").Where("instructor_id='teacher' AND room_id='room' AND date < '2026-10-01' AND status=1").Count(&n).Error; err != nil || n != 4 {
		t.Fatalf("September assignment: %d %v", n, err)
	}
	if err := db.Raw(`SELECT count(*) FROM events WHERE series_id=(SELECT series_id FROM events WHERE id=?)
		AND revision=1 AND instructor_id='' AND room_id IS NULL AND date IN ('2026-10-02','2026-10-09')`, members[0].Id).Scan(&n).Error; err != nil || n != 2 {
		t.Fatalf("October assignments in September series: %d %v", n, err)
	}
	var workloads []*rpc.WorkloadRef
	if err := db.Raw(`SELECT w.id, w.revision FROM events e JOIN workload_charges ch ON ch.event_id=e.id
		JOIN workload_items w ON w.id=ch.workload_id WHERE e.date='2026-10-14' AND e.start_minute=885 AND e.department_id=44
		AND jsonb_array_length(e.audiences)=1 AND e.audiences->0->>'Group' IN ('10101','10102')`).Scan(&workloads).Error; err != nil || len(workloads) != 2 {
		t.Fatalf("independent practices: %v %v", workloads, err)
	}
	_, err = svc.PlaceWorkload(ctx, &rpc.WorkloadPlaceRequest{RequestId: "aaaabbbb-cccc-4ddd-8eee-000000000001", StartMinute: 510,
		Day: &rpc.WorkloadDay{WorkloadId: workloads[0].Id, Revision: workloads[0].Revision, AdditionalWorkloads: workloads[1:], DepartmentId: 44, Date: "2026-10-14", Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: 3, DateTo: "2026-10-14"}}, SelectedDates: []string{"2026-10-14"}}, service.Actor{ID: "regular", CanEdit: true})
	if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "общей лекции") {
		t.Fatalf("ordinary placement should reject combined practice: %v", err)
	}
	input := &rpc.ScheduleFetchRequest{Filter: &pb.ScheduleFilter{DateFrom: "2026-10-05", DateTo: "2026-10-05", Group: "10401"}, IncludeDrafts: true}
	view, err := svc.Schedule(ctx, input, service.Actor{CanEdit: true})
	if err != nil || len(view.Events) != 1 || view.Events[0].Details.ExpectedAttendance != 24 || view.Events[0].Details.GetStartMinute() != 540 || view.Events[0].Details.DurationMinutes != 300 {
		t.Fatalf("cycle calendar: %v, %v", view, err)
	}
	sharedID := view.Events[0].Id
	input.Filter.Group = "10402"
	view, err = svc.Schedule(ctx, input, service.Actor{CanEdit: true})
	if err != nil || len(view.Events) != 1 || view.Events[0].Id != sharedID || len(view.Events[0].Details.Audiences) != 2 {
		t.Fatalf("shared cycle: %v, %v", view, err)
	}
	if err := db.Raw(`SELECT count(DISTINCT cycle_id) FROM events WHERE date='2026-10-05'
		AND jsonb_array_length(audiences)=1 AND audiences->0->>'Group' IN ('10513','10514','10518')`).Scan(&n).Error; err != nil || n != 3 {
		t.Fatalf("three independent cycles: %d %v", n, err)
	}
	input.Filter = &pb.ScheduleFilter{DateFrom: "2026-10-13", DateTo: "2026-10-13", Group: "10101"}
	view, err = svc.Schedule(ctx, input, service.Actor{CanEdit: true})
	if err != nil || len(view.Events) != 3 || len(view.Events[0].Details.Audiences) != 10 || view.Events[0].Details.ExpectedAttendance != 120 || view.Events[0].GetRoom() != nil {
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
