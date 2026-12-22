package service

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
	"gorm.io/gorm"
)

func (a Actor) CycleDepartments() []int32 {
	var departments []int32
	for _, id := range a.Departments {
		if slices.Contains(a.AssignmentDepartments, id) {
			departments = append(departments, id)
		}
	}
	return departments
}

func cycleByRef(ctx context.Context, tx *storage.Storage, ref *rpc.WorkloadRef) (models.Cycle, error) {
	cycle, err := tx.Cycle(ctx, ref.GetId())
	if errors.Is(err, gorm.ErrRecordNotFound) || err == nil && cycle.Revision != ref.GetRevision() {
		return cycle, planConflict("цикл изменился, откройте его заново")
	}
	return cycle, err
}

func readCycleSchedule(input *rpc.CycleSchedule) (models.CycleSchedule, error) {
	p := models.CycleSchedule{Date: input.GetDate(), StartMinute: input.GetStartMinute(), HoursPerDay: input.GetHoursPerDay(), Overrides: make(map[string]models.CycleTiming)}
	if len(input.GetOverrides()) > 370 || p.StartMinute < dayStart || p.StartMinute >= dayEnd || p.HoursPerDay < 1 || p.HoursPerDay > curriculum.CycleHoursPerDay {
		return p, invalid("укажите время начала и от 1 до 16 академических часов в день")
	}
	for _, override := range input.Overrides {
		d := override.GetDate()
		if _, err := date(d); err != nil {
			return p, err
		}
		if _, exists := p.Overrides[d]; exists || override.StartMinute == nil && override.Hours == nil {
			return p, invalid("проверьте параметры дней цикла")
		}
		p.Overrides[d] = models.CycleTiming{StartMinute: override.StartMinute, Hours: override.Hours}
	}
	return p, nil
}

func cycleScheduleProto(p models.CycleSchedule) *rpc.CycleSchedule {
	out := &rpc.CycleSchedule{Date: p.Date, StartMinute: p.StartMinute, HoursPerDay: p.HoursPerDay, Dates: p.Dates}
	for _, day := range slices.Sorted(maps.Keys(p.Overrides)) {
		v := p.Overrides[day]
		out.Overrides = append(out.Overrides, &rpc.CycleTiming{Date: day, StartMinute: v.StartMinute, Hours: v.Hours})
	}
	return out
}

func cycleTeachingDay(d time.Time, holiday string) bool {
	return d.Weekday() != time.Sunday && holiday == ""
}

func buildCycleDays(item models.WorkloadItem, p models.CycleSchedule, cal catalog) ([]models.Event, error) {
	first, err := date(p.Date)
	if err != nil {
		return nil, err
	}
	if !cycleTeachingDay(first, cal.holidays[first]) || first.Before(item.DateFrom) {
		return nil, invalid("выберите учебную дату в периоде нагрузки")
	}
	var days []models.Event
	remaining := remainingHours(item)
	if remaining <= 0 {
		return nil, planConflict("вся нагрузка уже размещена")
	}
	editDates := p.Dates
	for d := first; remaining > 0 && !d.After(item.DateTo); d = d.AddDate(0, 0, 1) {
		if len(editDates) > 0 {
			moved, err := date(editDates[0])
			if err != nil || moved.Before(d) || moved.After(item.DateTo) ||
				len(days) == 0 && !moved.Equal(first) || !cycleTeachingDay(moved, cal.holidays[moved]) {
				return nil, planConflict("проверьте даты перенесённых дней цикла")
			}
			d, editDates = moved, editDates[1:]
		}
		if !cycleTeachingDay(d, cal.holidays[d]) {
			continue
		}
		day := d.Format(time.DateOnly)
		override := p.Overrides[day]
		start, hours := p.StartMinute, min(remaining, p.HoursPerDay)
		if override.StartMinute != nil {
			start = *override.StartMinute
		}
		if override.Hours != nil {
			hours = *override.Hours
		}
		duration := cmp.Or(p.FixedDurationMinutes, hours*45)
		if hours > remaining || hours < 1 || hours > curriculum.CycleHoursPerDay || hours*45 > duration || !withinTeachingDay(start, duration) {
			return nil, invalid(day + " · проверьте остаток нагрузки и границы учебного дня")
		}
		e := models.Event{
			TermID: item.TermID, SubjectID: item.SubjectID, Type: item.Type, Audiences: item.Audiences,
			DepartmentID: item.DepartmentID, Equipment: item.Equipment, Status: draft,
			Date: &d, StartMinute: &start, DurationMinutes: duration,
		}
		for _, a := range e.Audiences {
			if problem := cal.periodProblem(e, a); problem != "" {
				return nil, planConflict(day + " · " + a.Group + " · " + problem)
			}
		}
		if p.FixedDurationMinutes != 0 {
			override.Hours = &hours
			p.Overrides[day] = override
		}
		days = append(days, e)
		remaining -= hours
	}
	if remaining > 0 {
		return nil, planConflict("дни цикла выходят за период нагрузки")
	}
	return days, nil
}

func audienceGroups(audiences []models.Audience) []string {
	groups := make([]string, 0, len(audiences))
	for _, a := range audiences {
		groups = append(groups, a.Group)
	}
	slices.Sort(groups)
	return slices.Compact(groups)
}

func cycleDayAudience(kind enums.EventType, a models.Audience) models.Audience {
	if kind != enums.EventType_EVENT_TYPE_CLINICAL_CYCLE {
		a.Subgroup = ""
	}
	return a
}

func cycleDayOverlap(a models.Audience, other *models.Event) bool {
	return slices.ContainsFunc(other.Audiences, func(b models.Audience) bool {
		return audiencesOverlap(a, cycleDayAudience(other.Type, b))
	})
}

const cycleDayOccupied = "День группы занят циклом"

func cycleDayConflict(event, other models.Event) bool {
	return (curriculum.IsCycle(event.Type) || curriculum.IsCycle(other.Type)) &&
		slices.ContainsFunc(event.Audiences, func(a models.Audience) bool {
			return cycleDayOverlap(cycleDayAudience(event.Type, a), &other)
		})
}

func checkCycleOccupancy(event models.Event, scheduled []models.Event) error {
	for _, other := range scheduled {
		if other.ID == event.ID {
			continue
		}
		for _, a := range event.Audiences {
			if cycleDayOverlap(cycleDayAudience(event.Type, a), &other) {
				return planConflict(fmt.Sprintf("%s · группа %s уже занята", event.Date.Format(time.DateOnly), a.Group))
			}
		}
	}
	return nil
}

func (s *Service) PlanCycles(ctx context.Context, in *rpc.CyclePlanRequest, actor Actor) error {
	return s.PlanCyclesWithDuration(ctx, in, actor, 0)
}

func (s *Service) PlanCyclesWithDuration(ctx context.Context, in *rpc.CyclePlanRequest, actor Actor, minutes int32) error {
	if !actor.CanEdit {
		return denied()
	}
	if in.GetTermId() == "" || len(in.Workload) > 50 || in.Cycle != nil && len(in.Workload) != 0 ||
		in.Remove && (in.Cycle == nil || in.Schedule != nil) || in.Cycle == nil && len(in.Workload) == 0 {
		return invalid("выберите нагрузку или размещённый цикл")
	}
	var roster []Group
	var schedule models.CycleSchedule
	var err error
	if !in.Remove {
		schedule, err = readCycleSchedule(in.Schedule)
		if err != nil {
			return err
		}
		roster, err = s.groups(ctx)
		if err != nil {
			return err
		}
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		var cycle models.Cycle
		var previous []models.Event
		var items []models.WorkloadItem
		if in.Cycle != nil {
			cycle, err = cycleByRef(ctx, tx, in.Cycle)
			if err != nil {
				return err
			}
			item, err := tx.WorkloadByID(ctx, cycle.WorkloadID)
			if err != nil {
				return err
			}
			if item.TermID != in.TermId {
				return invalid("цикл относится к другому семестру")
			}
			if cycle.Confirmed && !in.Remove {
				return planConflict("кафедра уже назначила ресурсы на все дни цикла")
			}
			previous, err = tx.CycleEvents(ctx, []string{cycle.ID})
			if err != nil {
				return err
			}
			if in.Remove {
				return unplaceEvents(ctx, tx, previous, []string{cycle.ID}, actor, "Цикл снят с расписания")
			}
			items, err = cycleWorkloads(ctx, tx, cycle.ID)
			if err != nil {
				return err
			}
		} else {
			ids := make([]string, 0, len(in.Workload))
			for _, ref := range in.Workload {
				if slices.Contains(ids, ref.GetId()) {
					return invalid("позиция нагрузки указана несколько раз")
				}
				ids = append(ids, ref.GetId())
			}
			byID, err := workloadsByID(ctx, tx, ids)
			if err != nil {
				return err
			}
			for _, ref := range in.Workload {
				item, ok := byID[ref.GetId()]
				if !ok || item.Revision != ref.GetRevision() {
					return planConflict("нагрузка изменилась, обновите реестр")
				}
				items = append(items, item)
			}
			placed, err := tx.CycleIDsForWorkloads(ctx, ids)
			if err != nil {
				return err
			}
			if len(placed) != 0 {
				return planConflict("цикл по этой позиции уже размещён")
			}
			cycle = models.Cycle{ID: newID(), WorkloadID: items[0].ID}
		}
		for _, item := range items {
			if item.TermID != in.TermId || !curriculum.IsCycle(item.Type) || !IsDepartment(item.DepartmentID) {
				return invalid("выберите нагрузку цикла с указанной кафедрой")
			}
			if err := validateClinicalWorkload(item); err != nil {
				return err
			}
		}
		item, err := combineCycleWorkload(items)
		if err != nil {
			return err
		}
		if err := bindSubject(ctx, tx, item.SubjectID, item.DepartmentID); err != nil {
			return err
		}
		schedule.FixedDurationMinutes = minutes
		if in.Cycle != nil {
			schedule.FixedDurationMinutes = cycle.Schedule.FixedDurationMinutes
		}
		if schedule.FixedDurationMinutes != 0 && schedule.HoursPerDay*45 > schedule.FixedDurationMinutes {
			return invalid("часы нагрузки не помещаются в интервал цикла")
		}
		if schedule.Date == cycle.Schedule.Date {
			schedule.Dates = cycle.Schedule.Dates
		}
		cycle.Revision++
		return placeCycle(ctx, tx, cycle, schedule, item, items, roster, previous, actor.ID)
	})
}

func cycleDaysByID(ctx context.Context, tx *storage.Storage, ids []string) (map[string][]models.Event, error) {
	events, err := tx.CycleEvents(ctx, ids)
	if err != nil {
		return nil, err
	}
	byCycle := make(map[string][]models.Event, len(ids))
	for _, e := range events {
		byCycle[*e.CycleID] = append(byCycle[*e.CycleID], e)
	}
	return byCycle, nil
}

func cycleWorkloads(ctx context.Context, tx *storage.Storage, id string) ([]models.WorkloadItem, error) {
	links, err := tx.CycleWorkloads(ctx, []string{id})
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(links))
	for _, link := range links {
		ids = append(ids, link.WorkloadID)
	}
	return tx.WorkloadByIDs(ctx, ids)
}

func combineCycleWorkload(items []models.WorkloadItem) (models.WorkloadItem, error) {
	if len(items) == 0 {
		return models.WorkloadItem{}, planConflict("нагрузка цикла не найдена")
	}
	first := items[0]
	for i := 1; i < len(items); i++ {
		other := items[i]
		if other.TermID != first.TermID || other.Semester != first.Semester || other.Type != first.Type || other.SubjectID != first.SubjectID || other.DepartmentID != first.DepartmentID ||
			remainingHours(other) != remainingHours(first) || overlapsWorkload(other, items[:i]) {
			return first, invalid("для общего цикла выберите разные группы одной дисциплины с одинаковым остатком часов")
		}
	}
	item, _ := combinePlacementItems(items)
	if len(item.Audiences) > 50 || item.DateTo.Before(item.DateFrom) {
		return item, invalid("для общего цикла нужен общий период и не более 50 групп и подгрупп")
	}
	return item, nil
}

func cycleHours(timing models.CycleTiming, duration int32) int32 {
	if timing.Hours != nil {
		return *timing.Hours
	}
	return duration / 45
}

func placeCycle(ctx context.Context, tx *storage.Storage, cycle models.Cycle, schedule models.CycleSchedule, item models.WorkloadItem, items []models.WorkloadItem, groups []Group, previous []models.Event, author string) error {
	holidays, err := tx.Holidays(ctx, item.DateFrom, item.DateTo)
	if err != nil {
		return err
	}
	periods, err := tx.Periods(ctx, item.DateFrom, item.DateTo)
	if err != nil {
		return err
	}
	old := cycle.Schedule.Overrides
	for _, e := range previous {
		item.DraftHours -= cycleHours(old[e.Date.Format(time.DateOnly)], e.DurationMinutes)
	}
	cycle.Schedule = schedule
	days, err := buildCycleDays(item, cycle.Schedule, catalogFromRows(storage.Catalog{Holidays: holidays, Periods: periods}))
	if err != nil {
		return err
	}
	used := make(map[string]models.CycleTiming)
	var movedDates []string
	for _, e := range days {
		d := e.Date.Format(time.DateOnly)
		if override, ok := cycle.Schedule.Overrides[d]; ok {
			used[d] = override
		}
		if len(cycle.Schedule.Dates) > 0 {
			movedDates = append(movedDates, d)
		}
	}
	cycle.Schedule.Overrides, cycle.Schedule.Dates = used, movedDates
	occupied, err := tx.CycleOccupancy(ctx, *days[0].Date, *days[len(days)-1].Date, audienceGroups(item.Audiences))
	if err != nil {
		return err
	}
	byDay := eventsByDate(slices.DeleteFunc(occupied, func(e models.Event) bool {
		return e.CycleID != nil && *e.CycleID == cycle.ID
	}))
	for _, e := range days {
		if err := checkCycleOccupancy(e, byDay[*e.Date]); err != nil {
			return err
		}
	}
	if slices.EqualFunc(days, previous, func(a, b models.Event) bool {
		date := a.Date.Format(time.DateOnly)
		return a.Date.Equal(*b.Date) && *a.StartMinute == *b.StartMinute && a.DurationMinutes == b.DurationMinutes &&
			cycleHours(used[date], a.DurationMinutes) == cycleHours(old[date], b.DurationMinutes)
	}) {
		return tx.SaveCycle(ctx, &cycle)
	}
	if len(previous) > 0 {
		if err := tx.RemoveCycleEvents(ctx, cycle.ID); err != nil {
			return err
		}
		cycle.Resources = models.CycleResources{}
	}
	if err := refreshCycleAttendance(ctx, tx, days, groups); err != nil {
		return err
	}
	var placements []models.WorkloadPlacement
	now := time.Now()
	for i := range days {
		e := &days[i]
		e.ID, e.CycleID, e.SeriesID, e.Revision = newID(), &cycle.ID, &cycle.ID, 1
		e.AuthorID, e.CreatedAt, e.UpdatedAt = author, now, now
		placements = append(placements, models.WorkloadPlacement{
			EventID: e.ID, WorkloadID: cycle.WorkloadID, Hours: cycleHours(used[e.Date.Format(time.DateOnly)], e.DurationMinutes), Ordinal: int32(i), RequestHash: []byte{},
		})
	}
	if err := tx.SaveCycle(ctx, &cycle); err != nil {
		return err
	}
	if cycle.Revision == 1 {
		links := make([]models.CycleWorkload, 0, len(items))
		for _, w := range items {
			links = append(links, models.CycleWorkload{CycleID: cycle.ID, WorkloadID: w.ID})
		}
		if err := tx.LinkCycleWorkload(ctx, links); err != nil {
			return err
		}
	}
	if err := tx.InsertEvents(ctx, days); err != nil {
		return err
	}
	return tx.InsertPlacements(ctx, placements, items)
}

func (s *Service) Cycles(ctx context.Context, in *rpc.CyclesFetchRequest, actor Actor, teachers []*pb.Instructor) (*rpc.CyclesFetchResponse, error) {
	office := in.DepartmentId == 0
	if office && !actor.CanEdit || !office && !slices.Contains(actor.CycleDepartments(), in.DepartmentId) {
		return nil, denied()
	}
	if len(in.WorkloadIds) > 370 || !office && len(in.WorkloadIds) > 0 {
		return nil, invalid("проверьте выбранные позиции нагрузки")
	}
	if len(in.CycleIds) > 50 || office && len(in.CycleIds) > 0 {
		return nil, invalid("проверьте выбранные циклы")
	}
	out := &rpc.CyclesFetchResponse{}
	if in.TermId == "" {
		terms, err := s.store.Terms(ctx, time.Time{})
		if err != nil {
			return nil, err
		}
		out.Terms = termsProto(terms)
		return out, nil
	}
	if len(in.WorkloadIds) > 0 {
		var err error
		out.BusyDays, err = s.cycleCalendar(ctx, in.TermId, in.WorkloadIds)
		return out, err
	}
	cycles, err := s.store.Cycles(ctx, in.TermId, in.DepartmentId)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(cycles))
	for _, cycle := range cycles {
		ids = append(ids, cycle.ID)
	}
	links, err := s.store.CycleWorkloads(ctx, ids)
	if err != nil {
		return nil, err
	}
	itemIDs := make([]string, 0, len(links))
	for _, link := range links {
		itemIDs = append(itemIDs, link.WorkloadID)
	}
	var rows []models.WorkloadItem
	if office {
		rows, err = s.store.Workload(ctx, in.TermId)
	} else if len(itemIDs) > 0 {
		rows, err = s.store.WorkloadByIDs(ctx, itemIDs)
	}
	if err != nil {
		return nil, err
	}
	items := map[string]*rpc.WorkloadItem{}
	var subjects []string
	for _, row := range rows {
		if !curriculum.IsCycle(row.Type) {
			continue
		}
		item := workloadProto(row)
		items[row.ID] = item
		subjects = append(subjects, row.SubjectID)
		if office {
			out.Workload = append(out.Workload, item)
		}
	}
	references, err := s.store.EventReferences(ctx, []string{in.TermId}, subjects, nil)
	if err != nil {
		return nil, err
	}
	for _, sub := range references.Subjects {
		out.Subjects = append(out.Subjects, subjectProto(sub))
	}
	if len(references.Terms) != 1 {
		return nil, invalid("выберите семестр")
	}
	term := references.Terms[0]
	if office {
		slices.SortStableFunc(out.Workload, func(a, b *rpc.WorkloadItem) int {
			return cmp.Compare(placementRank(a), placementRank(b))
		})
		holidays, err := s.store.Holidays(ctx, term.DateFrom, term.DateTo)
		if err != nil {
			return nil, err
		}
		for _, h := range holidays {
			out.Holidays = append(out.Holidays, &pb.Holiday{Date: h.Date.Format(time.DateOnly), Name: h.Name})
		}
	}
	byCycle, err := cycleDaysByID(ctx, s.store, ids)
	if err != nil {
		return nil, err
	}
	byWorkload := make(map[string][]*rpc.WorkloadItem, len(cycles))
	for _, link := range links {
		byWorkload[link.CycleID] = append(byWorkload[link.CycleID], items[link.WorkloadID])
	}
	var optionEvents []models.Event
	optionDays := make(map[string]*rpc.CycleDay)
	for _, cycle := range cycles {
		p := &rpc.Cycle{Id: cycle.ID, Revision: cycle.Revision, Workload: items[cycle.WorkloadID], Workloads: byWorkload[cycle.ID], Confirmed: cycle.Confirmed}
		if office {
			p.Schedule = cycleScheduleProto(cycle.Schedule)
		} else {
			p.Resources = cycleResourcesProto(cycle.Resources)
		}
		includeOptions := !office && (cycle.ID == in.CycleId || slices.Contains(in.CycleIds, cycle.ID))
		for _, e := range byCycle[cycle.ID] {
			day := &rpc.CycleDay{Event: eventSnapshot(e, e.Status)}
			p.Days = append(p.Days, day)
			if includeOptions {
				optionEvents = append(optionEvents, e)
				optionDays[e.ID] = day
			}
		}
		out.Cycles = append(out.Cycles, p)
	}
	if len(optionEvents) > 0 {
		if err := s.cycleOptions(ctx, in.DepartmentId, optionEvents, teachers, optionDays, out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Service) cycleCalendar(ctx context.Context, termID string, ids []string) ([]*rpc.CycleBusyDay, error) {
	term, err := s.store.Term(ctx, termID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, invalid("выберите семестр")
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.store.WorkloadByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	groups := make(map[string][]models.Audience)
	for _, row := range rows {
		if row.TermID != termID || !curriculum.IsCycle(row.Type) {
			return nil, invalid("выберите нагрузки циклов в этом семестре")
		}
		for _, a := range row.Audiences {
			groups[a.Group] = append(groups[a.Group], cycleDayAudience(row.Type, a))
		}
	}
	occupied, err := s.store.CycleOccupancy(ctx, term.DateFrom, term.DateTo, slices.Sorted(maps.Keys(groups)))
	if err != nil {
		return nil, err
	}
	var result []*rpc.CycleBusyDay
	for _, e := range occupied {
		title := "Пары"
		if curriculum.IsCycle(e.Type) {
			title = e.Subject.Name
		}
		for _, group := range audienceGroups(e.Audiences) {
			if slices.ContainsFunc(groups[group], func(a models.Audience) bool { return cycleDayOverlap(a, &e) }) {
				cell := &rpc.CycleBusyDay{Date: e.Date.Format(time.DateOnly), Group: group, Title: title}
				if e.CycleID != nil {
					cell.CycleId = *e.CycleID
				}
				result = append(result, cell)
			}
		}
	}
	periods, err := s.store.Periods(ctx, term.DateFrom, term.DateTo)
	if err != nil {
		return nil, err
	}
	cal := catalogFromRows(storage.Catalog{Periods: periods})
	seen := map[[3]string]bool{}
	for _, item := range rows {
		for d := item.DateFrom; !d.After(item.DateTo); d = d.AddDate(0, 0, 1) {
			e := models.Event{TermID: termID, Type: item.Type, Date: &d}
			for _, a := range item.Audiences {
				if reason := cal.periodProblem(e, a); reason != "" {
					day := d.Format(time.DateOnly)
					key := [3]string{day, a.Group, reason}
					if !seen[key] {
						result = append(result, &rpc.CycleBusyDay{Date: day, Group: a.Group, Title: reason})
						seen[key] = true
					}
				}
			}
		}
	}
	return result, nil
}

func placementRank(item *rpc.WorkloadItem) int {
	if item.DraftHours+item.PublishedHours >= item.PlannedHours {
		return 1
	}
	return 0
}
