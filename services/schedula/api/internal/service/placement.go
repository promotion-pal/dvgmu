package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type placementPeriod struct {
	item     models.WorkloadItem
	base     models.Event
	catalog  catalog
	dates    []time.Time
	occupied map[time.Time][]models.Event
}

func loadPlacementPeriod(ctx context.Context, store *storage.Storage, day *rpc.WorkloadDay, groups []Group) (*placementPeriod, error) {
	if day.GetWorkloadId() == "" || day.GetRevision() < 1 || day.GetExpectedAttendance() < 0 {
		return nil, invalid("проверьте позицию нагрузки и число участников")
	}
	d, err := date(day.Date)
	if err != nil {
		return nil, err
	}
	item, err := store.WorkloadByID(ctx, day.WorkloadId)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("позиция нагрузки не найдена"))
	}
	if err != nil {
		return nil, err
	}
	if item.Revision != day.Revision {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("позиция изменилась, откройте её заново"))
	}
	if d.Before(item.DateFrom) || d.After(item.DateTo) {
		return nil, invalid("дата выходит за период нагрузки")
	}
	c, err := loadCatalog(ctx, store, false)
	if err != nil {
		return nil, err
	}
	dates, err := placementDates(d, day.Repeat, item, c.terms[item.TermID].DateFrom)
	if err != nil {
		return nil, err
	}
	availability, err := store.Availability(ctx, dates)
	if err != nil {
		return nil, err
	}
	occupied, err := store.OccupiedEvents(ctx, dates, true)
	if err != nil {
		return nil, err
	}
	availability.Rooms = c.Rooms
	base := models.Event{
		TermID: item.TermID, SubjectID: item.SubjectID, Subject: c.subjects[item.SubjectID],
		InstructorID: item.InstructorID, Type: item.Type, Audiences: item.Audiences,
		Date: &d, DurationMinutes: item.DurationMinutes, Equipment: item.Equipment,
		ExpectedAttendance: day.ExpectedAttendance, Department: strings.TrimSpace(day.Department),
		MeetingPoint: strings.TrimSpace(day.MeetingPoint),
	}
	return &placementPeriod{item: item, base: attendance(base, groups), catalog: catalogFromRows(availability), dates: dates, occupied: eventsByDate(occupied)}, nil
}

func placementDates(first time.Time, repeat *rpc.WorkloadRepeat, item models.WorkloadItem, termStart time.Time) ([]time.Time, error) {
	if repeat == nil {
		return []time.Time{first}, nil
	}
	_, last, err := dateRange(first.Format(time.DateOnly), repeat.DateTo, 370)
	if err != nil {
		return nil, err
	}
	if last.After(item.DateTo) || repeat.Weekday < 1 || repeat.Weekday > 7 ||
		repeat.Recurrence < scheduleenum.Recurrence_RECURRENCE_WEEKLY || repeat.Recurrence > scheduleenum.Recurrence_RECURRENCE_EVEN {
		return nil, invalid("проверьте период, день недели и повторение серии")
	}
	weekday := int32((int(first.Weekday())+6)%7 + 1)
	start := first.AddDate(0, 0, int((repeat.Weekday-weekday+7)%7))
	var dates []time.Time
	for d := start; !d.After(last); d = d.AddDate(0, 0, 7) {
		if matchesRecurrence(d, termStart, repeat.Recurrence) {
			dates = append(dates, d)
		}
	}
	if len(dates) == 0 {
		return nil, invalid("в выбранном периоде нет дат с таким повторением")
	}
	return dates, nil
}

func (p *placementPeriod) cell(date time.Time, room models.Room, start int32) (models.Event, *rpc.WorkloadCell) {
	event := p.base
	event.Date = &date
	event.RoomID, event.Room, event.StartMinute = &room.ID, room, &start
	if event.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && event.MeetingPoint == "" {
		event.MeetingPoint = room.Site.MeetingPoint
	}
	cell := &rpc.WorkloadCell{RoomId: room.ID, StartMinute: start}
	if p.item.PlannedHours-p.item.DraftHours-p.item.PublishedHours < p.item.HoursPerClass {
		cell.Blockers = append(cell.Blockers, "остатка нагрузки недостаточно для пары")
	}
	for _, issue := range p.catalog.check(event, p.occupied[date], false) {
		if issue.Type == scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING {
			cell.Warnings = append(cell.Warnings, issue.Message)
		} else {
			cell.Blockers = append(cell.Blockers, issue.Message)
		}
	}
	return event, cell
}

func (s *Service) WorkloadGrid(ctx context.Context, in *rpc.WorkloadGridFetchRequest) (*rpc.WorkloadGridFetchResponse, error) {
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	p, err := loadPlacementPeriod(ctx, s.store, in.Day, groups)
	if err != nil {
		return nil, err
	}
	result := &rpc.WorkloadGridFetchResponse{Item: workloadProto(p.item), DateCount: int32(len(p.dates))}
	if in.RoomId != "" {
		room, ok := p.catalog.rooms[in.RoomId]
		if !ok || !validTime(in.StartMinute, p.base.DurationMinutes) {
			return nil, invalid("выберите аудиторию и время занятия")
		}
		for _, date := range p.dates {
			_, cell := p.cell(date, room, in.StartMinute)
			result.Dates = append(result.Dates, &rpc.WorkloadDate{
				Date: date.Format(time.DateOnly), Blockers: cell.Blockers, Warnings: cell.Warnings,
			})
		}
		return result, nil
	}
	for _, start := range slotStarts(p.catalog.Rooms, p.base.DurationMinutes) {
		for _, room := range p.catalog.Rooms {
			if start < room.OpensAt || start+p.base.DurationMinutes > room.ClosesAt {
				continue
			}
			_, cell := p.cell(p.dates[0], room, start)
			if len(cell.Blockers) == 0 {
				cell.AvailableCount++
			}
			for _, date := range p.dates[1:] {
				_, next := p.cell(date, room, start)
				if len(next.Blockers) == 0 {
					cell.AvailableCount++
				}
			}
			if in.Day.Repeat != nil {
				// Series conflicts belong to individual dates in the cell preview.
				cell.Blockers, cell.Warnings = nil, nil
			}
			result.Cells = append(result.Cells, cell)
		}
	}
	return result, nil
}
