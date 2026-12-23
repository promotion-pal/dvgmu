package seed2026

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"maps"
	"net/http"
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
	screenStart = "2026-10-01"
	firstDay    = "2026-09-01"
	lastDay     = "2027-01-31"
)

type Report struct {
	SharedCandidates, SharedEvents, SharedPositions            int
	PlannedHours, SeptemberHours                               int32
	SeptemberEvents, Candidates                                int
	RoomConflicts                                              []string
	Groups, Subjects, Items, Cycles, Events, NoTeacher, NoRoom int
	UnplacedHours                                              int32
	lectureCharges                                             int
}

func Run(ctx context.Context, db *gorm.DB, groups []service.Group, apply bool, facilities Facilities, archives ...string) (Report, error) {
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
			if facilities.URL == "" || facilities.Token == "" {
				return errors.New("задайте PACKAGE_FACILITIES и FACILITIES_INTERNAL_TOKEN")
			}
			directory := storage.New(tx)
			directory.ConnectRooms(&http.Client{Timeout: 15 * time.Second}, facilities.URL, facilities.Token)
			if err := directory.CheckRoomProjection(ctx); err != nil {
				return err
			}
			svc.SetLectureHalls(facilities.LectureHallIDs)
			shared, err := report.resolveRooms(ctx, store, entries, facilities.LectureHallIDs)
			if err != nil {
				return err
			}
			loads, indices := report.lectureWorkloads(entries)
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
			primary := make([]*rpc.WorkloadItem, len(entries))
			streams := make(map[int][]*rpc.WorkloadRef)
			for i, group := range indices {
				primary[i] = items[group[0]]
				for _, j := range group[1:] {
					streams[i] = append(streams[i], &rpc.WorkloadRef{Id: items[j].Id, Revision: items[j].Revision})
				}
			}
			for _, b := range shared {
				if err := report.placeShared(ctx, svc, primary, entries, b, streams); err != nil {
					return fmt.Errorf("%s · %w", b.room.sources, err)
				}
			}
			for i, e := range entries {
				if i > 0 && entries[i-1].kind == enums.EventType_EVENT_TYPE_CYCLE && e.kind != enums.EventType_EVENT_TYPE_CYCLE {
					if err := analyzePlacements(tx); err != nil {
						return err
					}
				}
				if err := report.place(ctx, svc, primary[i], e, streams[i]); err != nil {
					return fmt.Errorf("%s · %s: %w", e.source, e.subject, err)
				}
			}
			if err := finalizeSeries(tx, term); err != nil {
				return err
			}
			if err := report.verify(ctx, tx, svc, term, expected, ids); err != nil {
				return err
			}
			if err := directory.CheckRoomProjection(ctx); err != nil {
				return err
			}
			if !apply {
				return preview
			}
			if report.NoRoom == report.Events {
				return errors.New("ни одно помещение ЭКРАНА не назначено, проверьте отчёт пробного запуска")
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

// Keep each source row for placement and room fallback, but charge one semester balance per group.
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
		cut, _ := slices.BinarySearch(e.dates, screenStart)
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
				r.lectureCharges += len(e.dates)
			}
		}
	}
	return loads, indices
}

func (w workload) occurrences() (dates, rooms []string) {
	type slot struct {
		date  string
		start int32
		room  string
	}
	var slots []slot
	for _, part := range w.parts {
		for i, day := range part.dates {
			s := slot{date: day, start: part.starts[i]}
			if part.rooms != nil {
				s.room = part.rooms[i].id
				if part.rooms[i].hall {
					s.room += ":hall"
				}
			}
			slots = append(slots, s)
		}
	}
	slices.SortFunc(slots, func(a, b slot) int {
		return cmp.Or(cmp.Compare(a.date, b.date), cmp.Compare(a.start, b.start))
	})
	for _, s := range slots {
		dates = append(dates, fmt.Sprintf("%s@%d", s.date, s.start))
		rooms = append(rooms, s.room)
	}
	return dates, rooms
}

func (r *Report) place(ctx context.Context, svc *service.Service, item *rpc.WorkloadItem, e entry, others []*rpc.WorkloadRef) error {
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
			TermId: item.TermId, Schedule: plan, Workload: []*rpc.WorkloadRef{{Id: item.Id, Revision: item.Revision}},
		}, actor, 5*60)
	}
	type slot struct {
		day, start int32
		room       string
	}
	var order []slot
	batches := map[slot][]string{}
	for i, date := range e.dates {
		d, _ := time.Parse(time.DateOnly, date)
		k := slot{day: int32(d.Weekday()), start: e.starts[i]}
		if e.rooms != nil {
			k.room = e.rooms[i].id
			if k.room != "" && e.rooms[i].shared {
				continue
			}
		}
		if len(batches[k]) == 0 {
			order = append(order, k)
		}
		batches[k] = append(batches[k], date)
	}
	for _, k := range order {
		dates := batches[k]
		blocked, err := placeSeries(ctx, svc, item, others, k.room, k.start, dates)
		if err != nil {
			return err
		}
		if len(others) > 0 && len(blocked) > 0 {
			if _, err := placeSeries(ctx, svc, item, others, "", k.start, slices.Sorted(maps.Keys(blocked))); err != nil {
				return err
			}
		}
		for j, day := range e.dates {
			if reason := blocked[day]; reason != "" && e.starts[j] == k.start {
				r.roomIssue(e, j, reason)
				e.rooms[j] = assignment{}
			}
		}
	}
	return nil
}

func placeSeries(ctx context.Context, svc *service.Service, item *rpc.WorkloadItem, others []*rpc.WorkloadRef, room string, start int32, dates []string) (map[string]string, error) {
	var id [16]byte
	rand.Read(id[:])
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	d, _ := time.Parse(time.DateOnly, dates[0])
	return svc.PlaceImportedWorkload(ctx, &rpc.WorkloadPlaceRequest{
		RoomId: room, RequestId: fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:]),
		StartMinute: start, SelectedDates: dates, Day: &rpc.WorkloadDay{
			WorkloadId: item.Id, Revision: item.Revision, AdditionalWorkloads: others, Date: dates[0], DepartmentId: item.DepartmentId,
			Repeat: &rpc.WorkloadRepeat{Recurrence: enums.Recurrence_RECURRENCE_WEEKLY, Weekday: int32(d.Weekday()), DateTo: dates[len(dates)-1]},
		},
	}, service.Actor{ID: "seed-autumn-2026", CanEdit: true})
}

func (r *Report) placeShared(ctx context.Context, svc *service.Service, items []*rpc.WorkloadItem, entries []entry, b binding, streams map[int][]*rpc.WorkloadRef) error {
	lead := b.dates[0][0]
	e := entries[lead.item]
	refs := slices.Clone(streams[lead.item])
	for _, at := range b.dates[0][1:] {
		item := items[at.item]
		refs = append(refs, &rpc.WorkloadRef{Id: item.Id, Revision: item.Revision})
		refs = append(refs, streams[at.item]...)
	}
	var dates []string
	for _, members := range b.dates {
		j := members[0].date
		if e.starts[j] != e.starts[lead.date] {
			return errors.New("разное начало общей серии")
		}
		dates = append(dates, e.dates[j])
	}
	blocked, err := placeSeries(ctx, svc, items[lead.item], refs, b.room.id, e.starts[lead.date], dates)
	if err != nil {
		return err
	}
	for i, members := range b.dates {
		if reason := blocked[dates[i]]; reason != "" {
			r.roomIssue(e, members[0].date, reason)
			for _, at := range members {
				entries[at.item].rooms[at.date] = assignment{}
			}
			continue
		}
		r.SharedEvents++
		r.SharedPositions += len(members)
	}
	return nil
}

// Rooms are checked in batches. Only the actual participants and time define the weekly series.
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
		if !ok || item.DateFrom != e.first || item.DateTo != e.last || item.PlannedHours != e.planned || item.HoursPerClass != e.hours || item.SubjectId != ids[e.subject] ||
			item.DepartmentId != e.department || item.Type != e.kind || !slices.EqualFunc(item.Audiences, e.audiences, func(a, b *pb.Audience) bool { return proto.Equal(a, b) }) {
			return fmt.Errorf("%s · не совпали данные нагрузки", e.source)
		}
	}
	var rows []struct {
		ID, Dates, Rooms        string
		Hours                   int32
		Events, Cycles, Charges int
	}
	err = tx.Raw(`WITH charged AS (
			SELECT ch.event_id, jsonb_agg(a.value) AS audiences
			FROM workload_charges ch JOIN workload_items w ON w.id=ch.workload_id
			CROSS JOIN LATERAL jsonb_array_elements(w.audiences) a
			WHERE w.term_id=? GROUP BY ch.event_id
		)
		SELECT w.id, coalesce(string_agg(to_char(e.date,'YYYY-MM-DD') || '@' || e.start_minute, ' ' ORDER BY e.date, e.start_minute), '') dates,
		coalesce(string_agg(coalesce(e.room_id,'') || CASE WHEN e.lecture_hall_assigned THEN ':hall' ELSE '' END, '|' ORDER BY e.date,e.start_minute) FILTER (WHERE e.id IS NOT NULL),'') rooms,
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
		dates, rooms := e.occurrences()
		hours := int32(len(dates)) * e.hours
		cycles := 0
		if e.kind == enums.EventType_EVENT_TYPE_CYCLE && len(dates) > 0 {
			hours = e.planned
			cycles = 1
		}
		if !ok || row.Rooms != strings.Join(rooms, "|") || row.Dates != strings.Join(dates, " ") || row.Hours != hours || row.Cycles != cycles {
			return fmt.Errorf("%s · не совпали даты, время, помещения, группы, кафедра или часы после записи", e.source)
		}
		charges += row.Charges
		r.Events += row.Events
		r.Cycles += row.Cycles
		r.UnplacedHours += e.planned - hours
	}
	r.Items = len(rows)
	if charges-r.Events != r.SharedPositions-r.SharedEvents+r.lectureCharges {
		return errors.New("проверьте списание нагрузки общих занятий")
	}
	slices.Sort(r.RoomConflicts)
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
	if r.Events-r.NoRoom != r.Candidates-len(r.RoomConflicts) {
		return errors.New("проверьте число назначенных аудиторий")
	}
	return nil
}
