package seed2026

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/service"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const (
	octoberStart = "2026-10-01"
	firstDay     = "2026-09-01"
	lastDay      = "2027-01-31"
)

type Report struct {
	PlannedHours, SeptemberHours                               int32
	SeptemberEvents                                            int
	Groups, Subjects, Items, Cycles, Events, NoTeacher, NoRoom int
	UnplacedHours                                              int32
	additionalCharges                                          int
}

func Run(ctx context.Context, db *gorm.DB, groups []service.Group, apply bool, archives ...string) (Report, error) {
	var report Report
	entries, err := readEntries()
	if err != nil {
		return report, err
	}
	report.Groups, err = checkGroups(entries, groups)
	if err != nil {
		return report, err
	}
	if err := report.countSemester(entries); err != nil {
		return report, err
	}
	preview := errors.New("пробная загрузка")
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SET LOCAL lock_timeout = '5s'").Error; err != nil {
			return err
		}
		if err := tx.Exec("SET LOCAL gin_pending_list_limit = 64").Error; err != nil {
			return err
		}
		tx = tx.Session(&gorm.Session{DisableNestedTransaction: true})
		return storage.New(tx).Write(ctx, func(store *storage.Storage) error {
			svc := service.New(store, time.UTC, func(context.Context) ([]service.Group, error) { return groups, nil })
			term, err := prepareTerm(ctx, tx, svc, archives)
			if err != nil {
				return err
			}
			ids, err := subjects(ctx, svc, store, entries)
			if err != nil {
				return err
			}
			report.Subjects = len(ids)
			loads, indices := report.lectureWorkloads(entries)
			report.pairCycles(entries, indices)
			inputs := make([]*rpc.WorkloadItem, 0, len(loads))
			for _, e := range loads {
				inputs = append(inputs, &rpc.WorkloadItem{TermId: term, SubjectId: ids[e.subject], DepartmentId: e.department,
					Type: e.kind, Audiences: e.audiences, DateFrom: e.first, DateTo: e.last, PlannedHours: e.planned, HoursPerClass: e.hours})
			}
			items, err := svc.SaveWorkloads(ctx, inputs)
			if err != nil {
				return err
			}
			if len(items) != len(loads) {
				return errors.New("сохранились не все позиции нагрузки")
			}
			expected := make(map[string]workload, len(items))
			for i, item := range items {
				expected[item.Id] = loads[i]
			}
			for i, e := range entries {
				if i > 0 && entries[i-1].kind == enums.EventType_EVENT_TYPE_CYCLE && e.kind != enums.EventType_EVENT_TYPE_CYCLE {
					if err := analyzePlacements(tx); err != nil {
						return err
					}
				}
				group := indices[i]
				if len(group) == 0 {
					continue
				}
				var others []*rpc.WorkloadRef
				for _, j := range group[1:] {
					others = append(others, &rpc.WorkloadRef{Id: items[j].Id, Revision: items[j].Revision})
				}
				if err := place(ctx, svc, items[group[0]], e, others); err != nil {
					return fmt.Errorf("%s · %s: %w", e.source, e.subject, err)
				}
			}
			if err := finalizeSeries(tx, term); err != nil {
				return err
			}
			if err := report.verify(ctx, tx, svc, term, expected, ids); err != nil {
				return err
			}
			if !apply {
				return preview
			}
			return nil
		})
	})
	if errors.Is(err, preview) {
		err = nil
	}
	return report, err
}

func prepareTerm(ctx context.Context, tx *gorm.DB, svc *service.Service, archives []string) (string, error) {
	terms, err := svc.Terms(ctx, firstDay)
	if err != nil {
		return "", err
	}
	c := &pb.Catalog{}
	id := "schedula-2026-2027"
	if len(terms) == 0 {
		c.Terms = []*pb.Term{{Id: id, Name: "2026/2027", AcademicYear: 2026, DateFrom: firstDay, DateTo: "2027-08-31"}}
	} else if terms[0].AcademicYear == 2026 {
		id = terms[0].Id
	} else {
		return "", errors.New("1 сентября уже входит в другой учебный период")
	}
	for _, archive := range archives {
		if strings.TrimSpace(archive) == id {
			return "", errors.New("код года занят публичным архивом")
		}
	}
	var occupied bool
	if err := tx.Raw(`SELECT EXISTS (SELECT FROM workload_items WHERE term_id = ?)
		OR EXISTS (SELECT FROM events WHERE term_id = ?)
		OR EXISTS (SELECT FROM course_plans WHERE term_id = ?)
		OR EXISTS (SELECT FROM terms WHERE id = ? AND academic_year <> 2026)`, id, id, id, id).Scan(&occupied).Error; err != nil {
		return "", err
	}
	if occupied {
		return "", errors.New("в 2026/27 уже есть данные или занят код года, повторная загрузка запрещена")
	}
	holidays, err := svc.Holidays(ctx, firstDay, lastDay)
	if err != nil {
		return "", err
	}
	for _, date := range strings.Fields("2026-11-04 2026-12-31 2027-01-01 2027-01-02 2027-01-03 2027-01-04 2027-01-05 2027-01-06 2027-01-07 2027-01-08") {
		if slices.ContainsFunc(holidays, func(h *pb.Holiday) bool { return h.Date == date }) {
			continue
		}
		var busy bool
		if err := tx.Raw(`SELECT EXISTS (SELECT FROM events WHERE date = ? AND deleted_at IS NULL)
			OR EXISTS (SELECT FROM bookings WHERE date = ? AND NOT cancelled)`, date, date).Scan(&busy).Error; err != nil {
			return "", err
		}
		if busy {
			return "", fmt.Errorf("%s · на неучебный день уже есть занятия или брони", date)
		}
		c.Holidays = append(c.Holidays, &pb.Holiday{Date: date, Name: "Неучебный день"})
	}
	return id, svc.SaveCatalog(ctx, c)
}

func subjects(ctx context.Context, svc *service.Service, store *storage.Storage, entries []entry) (map[string]string, error) {
	wanted := map[string]int32{}
	c := &pb.Catalog{}
	for _, e := range entries {
		if dept, ok := wanted[e.subject]; ok {
			if dept != e.department {
				return nil, fmt.Errorf("%s · разные кафедры у %s", e.source, e.subject)
			}
			continue
		}
		wanted[e.subject] = e.department
		c.Subjects = append(c.Subjects, &pb.Subject{Name: e.subject, DepartmentId: e.department})
	}
	if _, err := svc.CreateSubjects(ctx, c); err != nil {
		return nil, err
	}
	rows, err := store.Subjects(ctx, storage.SubjectFilter{})
	if err != nil {
		return nil, err
	}
	ids := map[string]string{}
	for _, row := range rows {
		for name, dept := range wanted {
			if strings.EqualFold(name, row.Name) && row.DepartmentID == dept {
				ids[name] = row.ID
			}
		}
	}
	if len(ids) != len(wanted) {
		return nil, errors.New("не все дисциплины найдены после записи")
	}
	return ids, nil
}

type workload struct {
	entry
	parts []entry
}

// Keep each source row for placement, but charge one semester balance per group.
func (r *Report) lectureWorkloads(entries []entry) ([]workload, [][]int) {
	type key struct {
		subject, group, first, last string
		department, hours           int32
	}
	lectures := make(map[key]int)
	var loads []workload
	indices := make([][]int, len(entries))
	for i, e := range entries {
		if e.kind != enums.EventType_EVENT_TYPE_LECTURE {
			indices[i] = []int{len(loads)}
			loads = append(loads, workload{entry: e, parts: []entry{e}})
			continue
		}
		cut, _ := slices.BinarySearch(e.dates, octoberStart)
		for n, group := range e.audiences {
			k := key{e.subject, group.Group, e.first, e.last, e.department, e.hours}
			j, ok := lectures[k]
			if !ok {
				j = len(loads)
				lectures[k] = j
				part := e
				part.audiences = []*pb.Audience{group}
				loads = append(loads, workload{entry: part})
			} else {
				loads[j].planned += e.planned
			}
			loads[j].parts = append(loads[j].parts, e)
			indices[i] = append(indices[i], j)
			if n > 0 {
				r.PlannedHours += e.planned
				r.SeptemberHours += int32(cut) * e.hours
				r.additionalCharges += len(e.dates)
			}
		}
	}
	return loads, indices
}

// Keep separate workload balances. Never split a larger set into arbitrary pairs.
func (r *Report) pairCycles(entries []entry, indices [][]int) {
	type key struct{ subject, dates string }
	sets := make(map[key][]int)
	for i, e := range entries {
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
			k := key{strings.ToLower(strings.Join(strings.Fields(e.subject), " ")), strings.Join(e.dates, " ")}
			sets[k] = append(sets[k], i)
		}
	}
	for _, set := range sets {
		if len(set) != 2 {
			continue
		}
		i, j := set[0], set[1]
		a, b := entries[i], entries[j]
		if len(a.audiences) != 1 || len(b.audiences) != 1 || a.subject != b.subject ||
			a.department != b.department || a.start != b.start || a.hours != b.hours || a.planned != b.planned ||
			a.first != b.first || a.last != b.last || !slices.Equal(a.starts, b.starts) {
			continue
		}
		x, y := a.audiences[0], b.audiences[0]
		if x.Group == y.Group || x.Group[:2] != y.Group[:2] || x.Course != y.Course || x.Subgroup != "" || y.Subgroup != "" {
			continue
		}
		indices[i] = append(indices[i], indices[j]...)
		indices[j] = nil
		r.additionalCharges += len(b.dates)
		cut, _ := slices.BinarySearch(b.dates, octoberStart)
		r.SeptemberEvents -= cut
	}
}

func (w workload) occurrences() []string {
	var dates []string
	for _, part := range w.parts {
		for i, day := range part.dates {
			dates = append(dates, fmt.Sprintf("%s@%04d", day, part.starts[i]))
		}
	}
	slices.Sort(dates)
	return dates
}

func place(ctx context.Context, svc *service.Service, item *rpc.WorkloadItem, e entry, others []*rpc.WorkloadRef) error {
	if len(e.dates) == 0 {
		return nil
	}
	actor := service.Actor{ID: "seed-autumn-2026", CanEdit: true}
	if e.kind == enums.EventType_EVENT_TYPE_CYCLE {
		plan := &rpc.CycleSchedule{Date: e.dates[0], StartMinute: e.start, HoursPerDay: e.hours}
		remaining := e.planned
		for i, date := range e.dates {
			days := int32(len(e.dates) - i)
			hours := e.hours
			if remaining < days*hours {
				hours -= 2
			}
			if hours < 1 || hours*days > remaining {
				return errors.New("не удалось распределить часы по дням")
			}
			if hours != e.hours {
				plan.Overrides = append(plan.Overrides, &rpc.CycleTiming{Date: date, Hours: &hours})
			}
			remaining -= hours
		}
		if remaining != 0 {
			return errors.New("остались нераспределённые часы цикла")
		}
		return svc.PlanCyclesWithDuration(ctx, &rpc.CyclePlanRequest{
			TermId: item.TermId, Schedule: plan, Workload: append([]*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}}, others...),
		}, actor, 5*60)
	}
	type slot struct {
		day, start int32
	}
	var order []slot
	batches := map[slot][]string{}
	for i, date := range e.dates {
		d, _ := time.Parse(time.DateOnly, date)
		k := slot{day: int32(d.Weekday()), start: e.starts[i]}
		if len(batches[k]) == 0 {
			order = append(order, k)
		}
		batches[k] = append(batches[k], date)
	}
	for _, k := range order {
		dates := batches[k]
		var id [16]byte
		rand.Read(id[:])
		id[6] = id[6]&0x0f | 0x40
		id[8] = id[8]&0x3f | 0x80
		if err := svc.PlaceImportedWorkload(ctx, &rpc.WorkloadPlaceRequest{
			RequestId:   fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:]),
			StartMinute: k.start, SelectedDates: dates, Day: &rpc.WorkloadDay{
				WorkloadId: item.Id, Revision: item.Revision, AdditionalWorkloads: others, Date: dates[0], DepartmentId: item.DepartmentId,
				Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: k.day, DateTo: dates[len(dates)-1]},
			},
		}, actor); err != nil {
			return err
		}
	}
	return nil
}

func finalizeSeries(tx *gorm.DB, term string) error {
	return tx.Exec(`WITH slots AS (
		SELECT e.id,
			CASE WHEN count(*) OVER slot > 1 THEN min(e.series_id) OVER slot END AS series_id,
			CASE WHEN count(*) OVER slot = 1 THEN 0
			     WHEN bool_and(((e.date - date_trunc('week', t.date_from)::date) / 7) % 2 = 0) OVER slot THEN 2
			     WHEN bool_and(((e.date - date_trunc('week', t.date_from)::date) / 7) % 2 = 1) OVER slot THEN 3
			     ELSE 1 END AS recurrence
		FROM events e JOIN terms t ON t.id = e.term_id
		WHERE e.term_id = ? AND e.cycle_id IS NULL AND e.author_id = 'seed-autumn-2026'
		WINDOW slot AS (PARTITION BY e.department_id, e.subject_id, e.type, e.audiences,
			extract(isodow FROM e.date), e.start_minute, e.duration_minutes)
	)
	UPDATE events e SET series_id = s.series_id, recurrence = s.recurrence
	FROM slots s WHERE e.id = s.id AND (e.series_id, e.recurrence) IS DISTINCT FROM (s.series_id, s.recurrence)`, term).Error
}

func analyzePlacements(tx *gorm.DB) error {
	return tx.Exec("ANALYZE workload_items, workload_charges, workload_placements, events, cycle_workloads").Error
}

func (r *Report) verify(ctx context.Context, tx *gorm.DB, svc *service.Service, term string, expected map[string]workload, ids map[string]string) error {
	if err := analyzePlacements(tx); err != nil {
		return err
	}
	items, err := svc.Workload(ctx, &rpc.WorkloadFetchRequest{TermId: term})
	if err != nil {
		return err
	}
	if len(items) != len(expected) {
		return errors.New("не все позиции доступны в реестре")
	}
	for _, item := range items {
		e, ok := expected[item.Id]
		if !ok || item.InstructorId != "" || item.DateFrom != e.first || item.DateTo != e.last || item.PlannedHours != e.planned || item.HoursPerClass != e.hours || item.SubjectId != ids[e.subject] ||
			item.DepartmentId != e.department || item.Type != e.kind || !slices.EqualFunc(item.Audiences, e.audiences, func(a, b *pb.Audience) bool { return proto.Equal(a, b) }) {
			return fmt.Errorf("%s · не совпали данные нагрузки", e.source)
		}
	}
	var rows []struct {
		ID, Dates               string
		Hours                   int32
		Events, Cycles, Charges int
	}
	err = tx.Raw(`WITH charged AS (
			SELECT ch.event_id, jsonb_agg(a.value) AS audiences
			FROM workload_charges ch JOIN workload_items w ON w.id=ch.workload_id
			CROSS JOIN LATERAL jsonb_array_elements(w.audiences) a
			WHERE w.term_id=? GROUP BY ch.event_id
		)
		SELECT w.id, coalesce(string_agg(to_char(e.date,'YYYY-MM-DD') || '@' || lpad(e.start_minute::text,4,'0'), ' ' ORDER BY e.date, e.start_minute), '') dates,
		coalesce(sum(p.hours),0) hours, count(e.id) charges, count(e.id) FILTER (WHERE p.workload_id=w.id) events, count(distinct cw.cycle_id) cycles
		FROM workload_items w LEFT JOIN workload_charges ch ON ch.workload_id=w.id
		LEFT JOIN workload_placements p ON p.event_id=ch.event_id
		LEFT JOIN charged ON charged.event_id=ch.event_id
		LEFT JOIN events e ON e.id=p.event_id AND e.deleted_at IS NULL AND e.status=1
			AND e.expected_attendance>0 AND e.audiences @> charged.audiences AND charged.audiences @> e.audiences
			AND jsonb_array_length(e.audiences)=jsonb_array_length(charged.audiences) AND e.subject_id=w.subject_id
			AND e.duration_minutes=CASE WHEN e.cycle_id IS NULL THEN w.duration_minutes ELSE 300 END
			AND e.department_id=w.department_id AND e.term_id=w.term_id AND e.type=w.type
		LEFT JOIN cycle_workloads cw ON cw.workload_id=w.id AND cw.cycle_id=e.cycle_id
		WHERE w.term_id=? GROUP BY w.id`, term, term).Scan(&rows).Error
	if err != nil {
		return err
	}
	if len(rows) != len(expected) {
		return errors.New("не совпало число позиций нагрузки")
	}
	var charges int
	for _, row := range rows {
		e, ok := expected[row.ID]
		dates := e.occurrences()
		hours := int32(len(dates)) * e.hours
		cycles := 0
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE && len(dates) > 0 {
			hours = e.planned
			cycles = 1
		}
		if !ok || row.Dates != strings.Join(dates, " ") || row.Hours != hours || row.Cycles != cycles {
			return fmt.Errorf("%s · не совпали даты, время, группы, кафедра или часы после записи", e.source)
		}
		charges += row.Charges
		r.Events += row.Events
		if row.Events > 0 {
			r.Cycles += row.Cycles
		}
		r.UnplacedHours += e.planned - hours
	}
	r.Items = len(rows)
	if charges-r.Events != r.additionalCharges {
		return errors.New("проверьте списание нагрузки общих занятий")
	}
	gaps, err := svc.Completeness(ctx, term)
	if err != nil {
		return err
	}
	for _, gap := range gaps {
		switch gap.Type {
		case enums.CompletenessGapType_COMPLETENESS_GAP_TYPE_ROOM:
			r.NoRoom++
		case enums.CompletenessGapType_COMPLETENESS_GAP_TYPE_INSTRUCTOR:
			r.NoTeacher++
		case enums.CompletenessGapType_COMPLETENESS_GAP_TYPE_TIME:
			return errors.New("есть занятия без времени")
		}
	}
	var valid bool
	if err := tx.Raw(`SELECT count(*) = ? AND bool_and(
			e.status=1 AND e.deleted_at IS NULL AND e.instructor_id=''
			AND e.other_instructors IS NULL AND e.shared_resources IS NULL
			AND e.room_id IS NULL AND NOT e.lecture_hall_assigned
			AND NOT EXISTS (SELECT FROM event_rooms er WHERE er.event_id=e.id)
			AND (e.cycle_id IS NULL OR jsonb_strip_nulls(c.resources) IS NOT DISTINCT FROM '{"InstructorID":""}'::jsonb))
		FROM events e LEFT JOIN cycles c ON c.id=e.cycle_id WHERE e.term_id=?`, r.Events, term).Scan(&valid).Error; err != nil {
		return err
	}
	if !valid || r.NoTeacher != r.Events || r.NoRoom != r.Events {
		return errors.New("все занятия должны быть черновиками без аудиторий и преподавателей")
	}
	return nil
}
