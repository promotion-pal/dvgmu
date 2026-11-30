package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type placementPeriod struct {
	item             models.WorkloadItem
	base             models.Event
	catalog          catalog
	dates            []time.Time
	attendanceByDate map[time.Time]int32
	occupied         map[time.Time][]models.Event
	groupsByEvent    map[string]string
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
	if item.HoursPerClass < 1 || int(item.HoursPerClass) > len(AcademicDurations()) {
		return nil, invalid("исправьте длительность занятия в реестре нагрузки: от 1 до 5 академических часов")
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
	var attendanceByDate map[time.Time]int32
	if base.ExpectedAttendance == 0 {
		attendanceByDate, err = loadPlacementAttendance(ctx, store, dates, item.Audiences, groups)
		if err != nil {
			return nil, err
		}
	}
	groupsByEvent := make(map[string]string, len(occupied))
	for _, lesson := range occupied {
		var labels []string
		for _, audience := range lesson.Audiences {
			label := "группа " + audience.Group
			if audience.Subgroup != "" {
				label += " (подгр. " + audience.Subgroup + ")"
			}
			labels = append(labels, label)
		}
		groupsByEvent[lesson.ID] = strings.Join(labels, ", ")
	}
	return &placementPeriod{
		item: item, base: base, catalog: catalogFromRows(availability), dates: dates,
		attendanceByDate: attendanceByDate, occupied: eventsByDate(occupied), groupsByEvent: groupsByEvent,
	}, nil
}

func loadPlacementAttendance(ctx context.Context, store *storage.Storage, dates []time.Time, audiences []models.Audience, groups []Group) (map[time.Time]int32, error) {
	var subgroupGroups []string
	for _, a := range audiences {
		if a.Subgroup != "" {
			subgroupGroups = append(subgroupGroups, a.Group)
		}
	}
	var memberships []models.SubgroupMembership
	if len(subgroupGroups) > 0 {
		var err error
		memberships, err = store.SubgroupMembershipsInRange(ctx, subgroupGroups, dates[0], dates[len(dates)-1])
		if err != nil {
			return nil, err
		}
	}
	counts := make(map[time.Time]int32, len(dates))
	for _, date := range dates {
		subgroups := make(map[[2]string]int32)
		for _, m := range memberships {
			if !date.Before(m.DateFrom) && !date.After(m.DateTo) {
				subgroups[[2]string{m.Group, m.Subgroup}]++
			}
		}
		counts[date] = audienceAttendance(audiences, groups, subgroups)
	}
	return counts, nil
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

func (p *placementPeriod) conflictDescription(issue *pb.Issue) string {
	ref := issue.ConflictingEvent
	if ref == nil || ref.StartMinute == nil {
		return issue.Message
	}
	parts := []string{ref.Title}
	if issue.Type != scheduleenum.IssueType_ISSUE_TYPE_BOOKING {
		if groups := p.groupsByEvent[ref.Id]; groups != "" {
			parts = append(parts, groups)
		}
	}
	parts = append(parts, clock(*ref.StartMinute)+"–"+clock(*ref.StartMinute+ref.DurationMinutes))
	return issue.Message + " — " + strings.Join(parts, " · ")
}

func (p *placementPeriod) cell(date time.Time, room models.Room, start int32, detailed bool) (models.Event, *rpc.WorkloadCell) {
	event := p.base
	event.Date = &date
	if event.ExpectedAttendance == 0 {
		event.ExpectedAttendance = p.attendanceByDate[date]
	}
	event.RoomID, event.Room, event.StartMinute = &room.ID, room, &start
	if event.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && event.MeetingPoint == "" {
		event.MeetingPoint = room.Site.MeetingPoint
	}
	cell := &rpc.WorkloadCell{RoomId: room.ID, StartMinute: start}
	if p.item.PlannedHours-p.item.DraftHours-p.item.PublishedHours < p.item.HoursPerClass {
		cell.Blockers = append(cell.Blockers, "остатка нагрузки недостаточно для занятия")
	}
	for _, issue := range p.catalog.check(event, p.occupied[date], false) {
		message := issue.Message
		if detailed {
			message = p.conflictDescription(issue)
		}
		if issue.Type == scheduleenum.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING {
			cell.Warnings = append(cell.Warnings, message)
		} else {
			cell.Blockers = append(cell.Blockers, message)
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
	result := &rpc.WorkloadGridFetchResponse{
		Item: workloadProto(p.item), DateCount: int32(len(p.dates)), ExpectedAttendance: p.base.ExpectedAttendance,
	}
	for _, count := range p.attendanceByDate {
		result.ExpectedAttendance = max(result.ExpectedAttendance, count)
	}
	if in.RoomId != "" {
		room, ok := p.catalog.rooms[in.RoomId]
		if !ok || !validTime(in.StartMinute, p.base.DurationMinutes) {
			return nil, invalid("выберите аудиторию и время занятия")
		}
		for _, date := range p.dates {
			_, cell := p.cell(date, room, in.StartMinute, true)
			result.Dates = append(result.Dates, &rpc.WorkloadDate{
				Date: date.Format(time.DateOnly), Blockers: cell.Blockers, Warnings: cell.Warnings,
			})
		}
		return result, nil
	}
	drafts, err := s.store.PlacedDrafts(ctx, p.item.ID, p.dates)
	if err != nil {
		return nil, err
	}
	for _, event := range drafts {
		result.Drafts = append(result.Drafts, eventSnapshot(event, draft))
	}
	for _, start := range academicStarts(p.base.DurationMinutes) {
		for _, room := range p.catalog.Rooms {
			if start < room.OpensAt || start+p.base.DurationMinutes > room.ClosesAt {
				continue
			}
			_, cell := p.cell(p.dates[0], room, start, in.Day.Repeat == nil)
			if len(cell.Blockers) == 0 {
				cell.AvailableCount++
			}
			for _, date := range p.dates[1:] {
				_, next := p.cell(date, room, start, false)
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

func (p *placementPeriod) selectedDates(in *rpc.WorkloadPlaceRequest) ([]time.Time, error) {
	if in.Day.Repeat == nil && len(in.SelectedDates) == 0 {
		return p.dates, nil
	}
	if len(in.SelectedDates) == 0 || len(in.SelectedDates) > len(p.dates) {
		return nil, invalid("подтвердите даты из предпросмотра")
	}
	wanted := make(map[string]bool, len(in.SelectedDates))
	for _, date := range in.SelectedDates {
		wanted[date] = true
	}
	var selected []time.Time
	for _, date := range p.dates {
		if wanted[date.Format(time.DateOnly)] {
			selected = append(selected, date)
		}
	}
	if len(selected) != len(in.SelectedDates) {
		return nil, invalid("выбранные даты повторяются или выходят за параметры серии")
	}
	return selected, nil
}

func (s *Service) PlaceWorkload(ctx context.Context, in *rpc.WorkloadPlaceRequest, actor Actor) ([]string, error) {
	if !workloadUUID.MatchString(in.RequestId) || in.RoomId == "" || in.StartMinute < 0 || in.StartMinute >= 1440 {
		return nil, invalid("выберите время и аудиторию")
	}
	canonical := proto.CloneOf(in)
	slices.Sort(canonical.SelectedDates)
	data, err := proto.MarshalOptions{Deterministic: true}.Marshal(canonical)
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(append(append(data, 0), actor.ID...))
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	var ids []string
	err = s.store.Write(ctx, func(tx *storage.Storage) error {
		previous, err := tx.PlacementsByRequest(ctx, in.RequestId)
		if err != nil {
			return err
		}
		if len(previous) > 0 {
			if !bytes.Equal(previous[0].RequestHash, digest[:]) {
				return invalid("код подтверждения уже относится к другому размещению")
			}
			for _, row := range previous {
				ids = append(ids, row.EventID)
			}
			return nil
		}
		p, err := loadPlacementPeriod(ctx, tx, in.Day, groups)
		if err != nil {
			return err
		}
		room, exists := p.catalog.rooms[in.RoomId]
		if !exists || !validTime(in.StartMinute, p.base.DurationMinutes) {
			return invalid("выберите аудиторию и время занятия")
		}
		dates, err := p.selectedDates(in)
		if err != nil {
			return err
		}
		remaining := p.item.PlannedHours - p.item.DraftHours - p.item.PublishedHours
		if len(dates) > int(remaining/p.item.HoursPerClass) {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("остатка нагрузки недостаточно для выбранных дат"))
		}
		var seriesID *string
		if in.Day.Repeat != nil {
			id := newID()
			seriesID = &id
		}
		now := time.Now()
		var events []models.Event
		var placements []models.WorkloadPlacement
		for i, date := range dates {
			e, cell := p.cell(date, room, in.StartMinute, true)
			if len(cell.Blockers) > 0 {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New(date.Format(time.DateOnly)+" — "+strings.Join(cell.Blockers, ". ")))
			}
			e.ID, e.Status, e.Revision, e.AuthorID, e.CreatedAt, e.UpdatedAt = newID(), draft, 1, actor.ID, now, now
			e.SeriesID = seriesID
			events = append(events, e)
			ids = append(ids, e.ID)
			placements = append(placements, models.WorkloadPlacement{
				EventID: e.ID, WorkloadID: p.item.ID, Hours: p.item.HoursPerClass,
				RequestID: in.RequestId, RequestHash: digest[:], Ordinal: int32(i),
			})
		}
		if err := tx.InsertEvents(ctx, events); err != nil {
			return err
		}
		return tx.InsertPlacements(ctx, placements)
	})
	if err != nil {
		return nil, err
	}
	return ids, nil
}

func (s *Service) UnplaceWorkload(ctx context.Context, in *rpc.WorkloadUnplaceRequest) error {
	if !validID(in.EventId) || in.Revision < 1 {
		return invalid("укажите занятие и его ревизию")
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		event, err := tx.PlacementEvent(ctx, in.EventId)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("размещение занятия из реестра не найдено"))
		}
		if err != nil {
			return err
		}
		if err := requireRevision(event, in.Revision, draft); err != nil {
			return err
		}
		if event.DeletedAt.Valid {
			return nil
		}
		return tx.RemoveDraft(ctx, event)
	})
}
