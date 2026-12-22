package service

import (
	"context"
	"errors"
	"slices"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) createCycleChange(ctx context.Context, in *rpc.ChangeCreateRequest, actor Actor, reason string) (*rpc.ChangeCreateResponse, error) {
	if in.Type != enums.ChangeType_CHANGE_TYPE_MOVE || in.StartMinute == nil || in.RoomId != "" || in.MeetingPoint != "" || in.InstructorId != "" {
		return nil, invalid("укажите новую дату и время для переноса цикла")
	}
	target, err := date(in.Date)
	if err != nil {
		return nil, err
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	out := &rpc.ChangeCreateResponse{}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		source, err := changeSource(ctx, tx, in, actor)
		if err != nil {
			return err
		}
		department := in.RequestingDepartmentId
		if department != 0 && !slices.Contains(actor.CycleDepartments(), department) {
			return denied()
		}
		cycle, err := tx.Cycle(ctx, *source.CycleID)
		if err != nil {
			return err
		}
		items, err := cycleWorkloads(ctx, tx, cycle.ID)
		if err != nil {
			return err
		}
		item, err := combineCycleWorkload(items)
		if err != nil {
			return err
		}
		days, err := tx.CycleEvents(ctx, []string{cycle.ID})
		if err != nil {
			return err
		}
		before := []models.Event{source}
		if in.WholeCycle {
			before = days
			if slices.ContainsFunc(before, func(e models.Event) bool {
				return e.Status != source.Status || department == 0 && !actor.CanReviewChanges && !e.HasInstructor(actor.ID)
			}) {
				return denied()
			}
		}
		after, err := proposeCycleDays(ctx, tx, before, item, target, *in.StartMinute)
		if err != nil {
			return err
		}
		changed := false
		for i, e := range after {
			changed = changed || !e.Date.Equal(*before[i].Date) || *e.StartMinute != *before[i].StartMinute
		}
		if !changed {
			return invalid("измените дату или время")
		}
		superseded, err := supersededCycleRequests(ctx, tx, cycle.ID, days, before)
		if err != nil {
			return err
		}
		out.Issues, err = checkCycleMove(ctx, tx, item, after, groups)
		if err != nil || hasBlockingIssue(out.Issues) {
			return err
		}
		for _, id := range superseded {
			if err := tx.RejectStaleChange(ctx, id); err != nil {
				return err
			}
		}
		change := models.Change{
			ID: newID(), EventID: &source.ID, EventRevision: source.Revision, RequestingDepartmentID: department,
			Before: before[0], After: after[0], CycleEvents: after, Type: in.Type, Status: pending,
			Reason: reason, AuthorID: actor.ID, AuthorName: actor.Name, SubmittedAt: time.Now(),
		}
		if in.WholeCycle {
			for _, e := range before {
				change.SeriesDates = append(change.SeriesDates, e.Date.Format(time.DateOnly))
			}
		}
		if department == 0 && !actor.CanReviewChanges {
			route := departmentReviewSteps([]int32{source.DepartmentID}, 0)
			change.ReviewRoute = transferReviewRoute(route, source, groups, true)
		}
		if err := tx.InsertChange(ctx, &change); err != nil {
			return err
		}
		out.Change = accessibleChange(change, actor)
		return nil
	})
	return out, err
}

func proposeCycleDays(ctx context.Context, tx *storage.Storage, before []models.Event, item models.WorkloadItem, first time.Time, start int32) ([]models.Event, error) {
	if first.Before(item.DateFrom) || first.After(item.DateTo) || start < dayStart || start >= dayEnd {
		return nil, invalid("выберите дату в периоде нагрузки и время в пределах учебного дня")
	}
	holidays, err := tx.Holidays(ctx, first, item.DateTo)
	if err != nil {
		return nil, err
	}
	cal := catalogFromRows(storage.Catalog{Holidays: holidays})
	if !cycleTeachingDay(first, cal.holidays[first]) {
		return nil, invalid("выберите учебную дату")
	}
	delta := start - *before[0].StartMinute
	day := first
	keepDates := first.Equal(*before[0].Date)
	var after []models.Event
	for _, e := range before {
		if keepDates {
			day = *e.Date
		}
		for !day.After(item.DateTo) && !cycleTeachingDay(day, cal.holidays[day]) {
			day = day.AddDate(0, 0, 1)
		}
		if day.After(item.DateTo) {
			return nil, planConflict("перенос выходит за период нагрузки")
		}
		e.Date, e.StartMinute = new(day), new(*e.StartMinute+delta)
		e.Revision++
		e.ChangeType = enums.ChangeType_CHANGE_TYPE_MOVE
		after = append(after, e)
		day = day.AddDate(0, 0, 1)
	}
	return after, nil
}

func supersededCycleRequests(ctx context.Context, tx *storage.Storage, cycleID string, days, moving []models.Event) ([]string, error) {
	changes, err := tx.PendingCycleChanges(ctx, cycleID)
	if err != nil || len(changes) == 0 {
		return nil, err
	}
	revisions := make(map[string]int32, len(days))
	for _, day := range days {
		revisions[day.ID] = day.Revision
	}
	movingIDs := make(map[string]bool, len(moving))
	for _, day := range moving {
		movingIDs[day.ID] = true
	}
	var ids []string
	for _, change := range changes {
		stale, overlap := false, false
		for _, proposed := range change.CycleEvents {
			revision, exists := revisions[proposed.ID]
			stale = stale || !exists || proposed.Revision != revision+1
			overlap = overlap || movingIDs[proposed.ID]
		}
		if !overlap {
			continue
		}
		if !stale {
			return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("по одному из дней цикла уже есть заявка на согласовании"))
		}
		ids = append(ids, change.ID)
	}
	return ids, nil
}

func checkCycleMove(ctx context.Context, tx *storage.Storage, item models.WorkloadItem, events []models.Event, groups []Group) ([]*pb.Issue, error) {
	var dates []time.Time
	moving := make(map[string]bool, len(events))
	for _, e := range events {
		if !e.Timed() || e.Date.Before(item.DateFrom) || e.Date.After(item.DateTo) ||
			!withinTeachingDay(*e.StartMinute, e.DurationMinutes) {
			return nil, invalid("перенесённые дни должны укладываться в учебный день и период нагрузки")
		}
		dates = append(dates, *e.Date)
		moving[e.ID] = true
	}
	if err := refreshCycleAttendance(ctx, tx, events, groups); err != nil {
		return nil, err
	}
	availability, err := tx.Availability(ctx, dates)
	if err != nil {
		return nil, err
	}
	occupied, err := tx.OccupiedEvents(ctx, dates, true)
	if err != nil {
		return nil, err
	}
	rowGroups := audienceGroups(item.Audiences)
	groupEvents, err := tx.CycleOccupancy(ctx, dates[0], dates[len(dates)-1], rowGroups)
	if err != nil {
		return nil, err
	}
	busy := eventsByDate(slices.DeleteFunc(groupEvents, func(e models.Event) bool { return moving[e.ID] }))
	byDay := eventsByDate(slices.DeleteFunc(occupied, func(e models.Event) bool { return moving[e.ID] }))
	cal := catalogFromRows(availability)
	var issues []*pb.Issue
	for _, e := range events {
		if err := checkCycleOccupancy(e, busy[*e.Date]); err != nil {
			return nil, err
		}
		for _, issue := range cal.checkSlot(e, byDay[*e.Date], slotScope{departmentMove: true, groupBreak: true}) {
			issues = append(issues, issue)
		}
		busy[*e.Date] = append(busy[*e.Date], e)
		byDay[*e.Date] = append(byDay[*e.Date], e)
	}
	return issues, nil
}

func approveCycleChange(ctx context.Context, tx *storage.Storage, change *models.Change, groups []Group, forward bool, now time.Time) ([]*pb.Issue, error) {
	cycle, err := tx.Cycle(ctx, *change.Before.CycleID)
	if err != nil {
		return nil, err
	}
	items, err := cycleWorkloads(ctx, tx, cycle.ID)
	if err != nil {
		return nil, err
	}
	item, err := combineCycleWorkload(items)
	if err != nil {
		return nil, err
	}
	days, err := tx.CycleEvents(ctx, []string{cycle.ID})
	if err != nil {
		return nil, err
	}
	positions := make(map[string]int, len(days))
	oldDates := make(map[string]string, len(days))
	for i, day := range days {
		positions[day.ID] = i
		oldDates[day.ID] = day.Date.Format(time.DateOnly)
	}
	var next []models.Event
	for _, proposed := range change.CycleEvents {
		index, ok := positions[proposed.ID]
		if !ok {
			return nil, planConflict("состав дней цикла изменился")
		}
		current := days[index]
		if err := requireRevision(current, proposed.Revision-1, change.Before.Status); err != nil {
			return nil, err
		}
		current.Date, current.StartMinute, current.Revision = proposed.Date, proposed.StartMinute, proposed.Revision
		current.ChangeType, current.UpdatedAt = proposed.ChangeType, now
		next = append(next, current)
	}
	issues, err := checkCycleMove(ctx, tx, item, next, groups)
	if err != nil || hasBlockingIssue(issues) || forward {
		return issues, err
	}
	for _, e := range next {
		if err := tx.UpdateEvent(ctx, &e); err != nil {
			return nil, err
		}
		days[positions[e.ID]] = e
	}
	slices.SortFunc(days, func(a, b models.Event) int { return a.Date.Compare(*b.Date) })
	cycle.Schedule = scheduleAfterCycleMove(cycle.Schedule, days, oldDates)
	cycle.Revision++
	if err := tx.SaveCycle(ctx, &cycle); err != nil {
		return nil, err
	}
	change.After, change.CycleEvents = next[0], next
	return issues, nil
}

func scheduleAfterCycleMove(schedule models.CycleSchedule, days []models.Event, oldDates map[string]string) models.CycleSchedule {
	previous := schedule.Overrides
	schedule.Date = days[0].Date.Format(time.DateOnly)
	schedule.Dates = make([]string, 0, len(days))
	schedule.Overrides = make(map[string]models.CycleTiming)
	var remaining int32
	for _, day := range days {
		remaining += cycleHours(previous[oldDates[day.ID]], day.DurationMinutes)
	}
	for _, day := range days {
		date := day.Date.Format(time.DateOnly)
		prior := previous[oldDates[day.ID]]
		hours := cycleHours(prior, day.DurationMinutes)
		override := models.CycleTiming{}
		if prior.Hours != nil || hours != min(schedule.HoursPerDay, remaining) {
			override.Hours = &hours
		}
		if prior.StartMinute != nil || *day.StartMinute != schedule.StartMinute {
			override.StartMinute = day.StartMinute
		}
		if override.StartMinute != nil || override.Hours != nil {
			schedule.Overrides[date] = override
		}
		schedule.Dates = append(schedule.Dates, date)
		remaining -= hours
	}
	return schedule
}
