package service

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type placementPeriod struct {
	importAuthor     string
	items            []models.WorkloadItem
	remaining        int32
	item             models.WorkloadItem
	base             models.Event
	catalog          catalog
	dates            []time.Time
	attendanceByDate map[time.Time]placementAttendance
	occupied         map[time.Time][]models.Event
	roomDays         map[time.Time]dayIndex
	eventBuffer      []models.Event
	groupsByEvent    map[string]string
}

// The leading reference remains on the wire for pre-stream clients.
func workloadRefs(day *rpc.WorkloadDay) []*rpc.WorkloadRef {
	refs := []*rpc.WorkloadRef{{Id: day.GetWorkloadId(), Revision: day.GetRevision()}}
	return append(refs, day.GetAdditionalWorkloads()...)
}

func placementItems(ctx context.Context, store *storage.Storage, day *rpc.WorkloadDay, imported bool) ([]models.WorkloadItem, error) {
	if len(day.AdditionalWorkloads) >= 50 {
		return nil, invalid("выберите не более 50 позиций нагрузки")
	}
	refs := workloadRefs(day)
	ids := make([]string, 0, len(refs))
	seen := make(map[string]bool, len(refs))
	for _, ref := range refs {
		if ref.GetId() == "" || ref.GetRevision() < 1 || seen[ref.Id] {
			return nil, invalid("проверьте выбранные позиции и их версии")
		}
		seen[ref.Id] = true
		ids = append(ids, ref.Id)
	}
	byID, err := workloadsByID(ctx, store, ids)
	if err != nil {
		return nil, err
	}
	items := make([]models.WorkloadItem, 0, len(refs))
	for _, ref := range refs {
		item, ok := byID[ref.Id]
		if !ok {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("позиция нагрузки не найдена"))
		}
		if item.Revision != ref.Revision {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("позиция изменилась, откройте её заново"))
		}
		if curriculum.IsCycle(item.Type) {
			return nil, invalid("разместите эту нагрузку во вкладке циклов")
		}
		if day.DepartmentId != 0 && item.DepartmentID != 0 && item.DepartmentID != day.DepartmentId {
			return nil, invalid("выберите кафедру нагрузки")
		}
		if len(items) > 0 {
			first := items[0]
			jointClass := imported && day.DepartmentId != 0 && (first.Type == scheduleenum.EventType_EVENT_TYPE_CLASS || first.Type == scheduleenum.EventType_EVENT_TYPE_LAB)
			if (!jointClass && first.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE) || item.Type != first.Type || item.TermID != first.TermID || item.Semester != first.Semester ||
				item.SubjectID != first.SubjectID || item.DurationMinutes != first.DurationMinutes || item.HoursPerClass != first.HoursPerClass ||
				(day.DepartmentId == 0 && item.InstructorID != first.InstructorID) {
				return nil, invalid("для общей лекции выберите лекционные позиции одного семестра и дисциплины с одинаковой длительностью")
			}
			if overlapsWorkload(item, items) {
				return nil, invalid("выбранные позиции включают пересекающиеся группы")
			}
		}
		items = append(items, item)
	}
	return items, nil
}

func workloadsByID(ctx context.Context, store *storage.Storage, ids []string) (map[string]models.WorkloadItem, error) {
	rows, err := store.WorkloadByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]models.WorkloadItem, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}
	return byID, nil
}

func overlapsWorkload(item models.WorkloadItem, others []models.WorkloadItem) bool {
	return slices.ContainsFunc(others, func(other models.WorkloadItem) bool {
		return sharesAudience(item.Audiences, other.Audiences)
	})
}

func remainingHours(item models.WorkloadItem) int32 {
	return item.PlannedHours - item.DraftHours - item.PublishedHours
}

func combinePlacementItems(items []models.WorkloadItem) (models.WorkloadItem, int32) {
	item := items[0]
	remaining := remainingHours(item)
	item.Audiences = slices.Clone(item.Audiences)
	item.Equipment = slices.Clone(item.Equipment)
	for _, next := range items[1:] {
		remaining = min(remaining, remainingHours(next))
		if next.DateFrom.After(item.DateFrom) {
			item.DateFrom = next.DateFrom
		}
		if next.DateTo.Before(item.DateTo) {
			item.DateTo = next.DateTo
		}
		item.Audiences = append(item.Audiences, next.Audiences...)
		for _, name := range next.Equipment {
			if !slices.Contains(item.Equipment, name) {
				item.Equipment = append(item.Equipment, name)
			}
		}
	}
	return item, remaining
}

type placementView int

const (
	roomPlacement placementView = iota
	groupPlacement
	hallPlacement
	importedStream
	groupWeek
	groupDay
)

func loadPlacementPeriod(ctx context.Context, store *storage.Storage, day *rpc.WorkloadDay, groups []Group, view placementView) (*placementPeriod, error) {
	if day.GetWorkloadId() == "" || day.GetRevision() < 1 || day.GetExpectedAttendance() < 0 {
		return nil, invalid("проверьте позицию нагрузки и число участников")
	}
	d, err := date(day.Date)
	if err != nil {
		return nil, err
	}
	items, err := placementItems(ctx, store, day, view == importedStream)
	if err != nil {
		return nil, err
	}
	item, remaining := combinePlacementItems(items)
	if len(item.Audiences) > 50 {
		return nil, invalid("в одном занятии допускается до 50 групп и подгрупп")
	}
	if item.HoursPerClass < 1 || int(item.HoursPerClass) > len(AcademicDurations()) {
		return nil, invalid("исправьте длительность занятия в реестре нагрузки: от 1 до 5 академических часов")
	}
	if d.Before(item.DateFrom) || d.After(item.DateTo) {
		return nil, invalid("дата выходит за период нагрузки")
	}
	term, err := store.Term(ctx, item.TermID)
	if err != nil {
		return nil, err
	}
	var dates []time.Time
	termStart := term.DateFrom
	if view == groupWeek || view == groupDay {
		last, e := date(day.GetRepeat().GetDateTo())
		if e != nil || last.Before(d) || last.After(item.DateTo) || last.Sub(d) >= 370*24*time.Hour || day.Repeat.GetRecurrence() < 1 || day.Repeat.GetRecurrence() > 3 {
			return nil, invalid("проверьте период и повторение")
		}
		for t := d; !t.After(last); t = t.AddDate(0, 0, 1) {
			if t.Weekday() != time.Sunday && (view == groupWeek || int32(t.Weekday()) == day.Repeat.Weekday) && matchesRecurrence(t, termStart, day.Repeat.Recurrence) {
				dates = append(dates, t)
			}
		}
	} else {
		dates, err = placementDates(d, day.Repeat, item, termStart)
	}
	if err != nil {
		return nil, err
	}
	subject, err := store.Subject(ctx, item.SubjectID)
	if err != nil {
		return nil, err
	}
	var availability storage.Catalog
	var occupied []models.Event
	if view == roomPlacement {
		availability, err = store.Availability(ctx, dates)
		if err == nil {
			availability.Rooms, err = store.Rooms(ctx)
		}
	} else {
		availability, err = store.GroupAvailability(ctx, dates)
	}
	if err != nil {
		return nil, err
	}
	if view != roomPlacement {
		occupied, err = store.PlannerEvents(ctx, dates, audienceGroups(item.Audiences), nil, nil)
	} else {
		occupied, err = store.OccupiedEvents(ctx, dates, true)
	}
	if err != nil {
		return nil, err
	}
	base := models.Event{
		TermID: item.TermID, SubjectID: item.SubjectID, Subject: subject,
		Type: item.Type, Audiences: item.Audiences,
		Date: &d, DurationMinutes: item.DurationMinutes, Equipment: item.Equipment,
		ExpectedAttendance: day.ExpectedAttendance, Department: strings.TrimSpace(day.Department),
		MeetingPoint: strings.TrimSpace(day.MeetingPoint),
	}
	base.AttendanceOverride = new(day.ExpectedAttendance)
	if day.DepartmentId != 0 {
		if base.Subject.DepartmentID != 0 && base.Subject.DepartmentID != day.DepartmentId {
			return nil, invalid("дисциплина закреплена за другой кафедрой")
		}
		if !IsDepartment(day.DepartmentId) || day.Repeat == nil {
			return nil, invalid("выберите кафедру нагрузки и повторение")
		}
		base.DepartmentID, base.Recurrence = day.DepartmentId, day.Repeat.Recurrence
	} else {
		base.InstructorID = item.InstructorID
	}
	var attendanceByDate map[time.Time]placementAttendance
	checkLecture := item.Type == scheduleenum.EventType_EVENT_TYPE_LECTURE && view != hallPlacement
	if len(dates) > 0 && (base.ExpectedAttendance == 0 || len(items) > 1 || checkLecture) {
		attendanceByDate, err = loadPlacementAttendance(ctx, store, dates, item.Audiences, groups)
		if err != nil {
			return nil, err
		}
	}
	period := &placementPeriod{
		items: items, remaining: remaining, item: item, base: base, catalog: catalogFromRows(availability), dates: dates,
		attendanceByDate: attendanceByDate,
	}
	if view == roomPlacement {
		period.setRoomOccupancy(occupied)
	} else {
		period.occupied = eventsByDate(occupied)
	}
	return period, nil
}

func (p *placementPeriod) setRoomOccupancy(events []models.Event) {
	p.occupied = eventsByDate(events)
	p.groupsByEvent = make(map[string]string, len(events))
	for _, lesson := range events {
		var labels []string
		for _, audience := range lesson.Audiences {
			label := "группа " + audience.Group
			if audience.Subgroup != "" {
				label += " (подгр. " + audience.Subgroup + ")"
			}
			labels = append(labels, label)
		}
		p.groupsByEvent[lesson.ID] = strings.Join(labels, ", ")
	}
}

func placementDates(first time.Time, repeat *rpc.WorkloadRepeat, item models.WorkloadItem, termStart time.Time) ([]time.Time, error) {
	if repeat == nil {
		if first.Weekday() == time.Sunday {
			return nil, invalid(sundayMessage)
		}
		return []time.Time{first}, nil
	}
	if repeat.Weekday == 7 {
		return nil, invalid(sundayMessage)
	}
	_, last, err := dateRange(first.Format(time.DateOnly), repeat.DateTo, 370)
	if err != nil {
		return nil, err
	}
	if last.After(item.DateTo) || repeat.Weekday < 1 || repeat.Weekday > 6 ||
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
	attendance := p.attendanceByDate[date]
	if event.ExpectedAttendance == 0 && len(attendance.missing) == 0 {
		event.ExpectedAttendance = attendance.known
	}
	event.RoomID, event.Room, event.StartMinute = &room.ID, room, &start
	if event.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && event.MeetingPoint == "" {
		event.MeetingPoint = room.Site.MeetingPoint
	}
	cell := &rpc.WorkloadCell{RoomId: room.ID, StartMinute: start}
	if p.base.ExpectedAttendance > 0 && p.base.ExpectedAttendance < attendance.known {
		cell.Blockers = append(cell.Blockers, "Указанная численность меньше числа студентов в выбранных группах")
	}
	if p.remaining < p.item.HoursPerClass {
		cell.Blockers = append(cell.Blockers, "остатка нагрузки недостаточно для занятия")
	}
	occupied := p.occupied[date]
	if p.roomDays != nil {
		p.eventBuffer = p.roomDays[date].relatedEvents(event, p.eventBuffer)
		occupied = p.eventBuffer
	}
	for _, issue := range p.catalog.check(event, occupied) {
		if issue.Type == scheduleenum.IssueType_ISSUE_TYPE_AUDIENCE && issue.Message == missingInstructorMessage {
			continue
		}
		message := issue.Message
		if detailed {
			message = p.conflictDescription(issue)
		}
		if event.ExpectedAttendance == 0 && issue.Message == missingAttendanceMessage && len(attendance.missing) > 0 {
			message += ": " + strings.Join(attendance.missing, ", ")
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
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	groups, err := s.placementGroups(ctx, in.Day, false)
	if err != nil {
		return nil, err
	}
	p, err := loadPlacementPeriod(ctx, s.store, in.Day, groups, roomPlacement)
	if err != nil {
		return nil, err
	}
	result := &rpc.WorkloadGridFetchResponse{
		Item: workloadProto(p.items[0]), DateCount: int32(len(p.dates)), ExpectedAttendance: p.base.ExpectedAttendance,
	}
	for _, row := range p.items {
		result.SelectedItems = append(result.SelectedItems, workloadProto(row))
	}
	for _, count := range p.attendanceByDate {
		if len(count.missing) == 0 && p.base.ExpectedAttendance == 0 {
			result.ExpectedAttendance = max(result.ExpectedAttendance, count.known)
		}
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
	ids := make([]string, 0, len(p.items))
	for _, row := range p.items {
		ids = append(ids, row.ID)
	}
	drafts, err := s.store.PlacedDrafts(ctx, ids, p.dates)
	if err != nil {
		return nil, err
	}
	for _, event := range drafts {
		result.Drafts = append(result.Drafts, eventSnapshot(event, draft))
	}
	p.roomDays = indexDays(p.occupied)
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

func (s *Service) placementGroups(ctx context.Context, day *rpc.WorkloadDay, requireRoster bool) ([]Group, error) {
	if day.GetWorkloadId() == "" || day.GetRevision() < 1 || day.GetExpectedAttendance() < 0 {
		return nil, nil
	}
	groups, err := s.groups(ctx)
	if !requireRoster && day.ExpectedAttendance > 0 && len(day.AdditionalWorkloads) == 0 && connect.CodeOf(err) == connect.CodeUnavailable {
		return nil, nil
	}
	return groups, err
}

func (p *placementPeriod) selectedDates(day *rpc.WorkloadDay, dates []string) ([]time.Time, error) {
	if day.Repeat == nil && len(dates) == 0 {
		return p.dates, nil
	}
	if len(dates) == 0 || len(dates) > len(p.dates) {
		return nil, invalid("подтвердите даты из предпросмотра")
	}
	wanted := make(map[string]bool, len(dates))
	for _, date := range dates {
		wanted[date] = true
	}
	var selected []time.Time
	for _, date := range p.dates {
		if wanted[date.Format(time.DateOnly)] {
			selected = append(selected, date)
		}
	}
	if len(selected) != len(dates) {
		return nil, invalid("выбранные даты повторяются или выходят за параметры серии")
	}
	return selected, nil
}

func (s *Service) PlaceWorkload(ctx context.Context, in *rpc.WorkloadPlaceRequest, actor Actor) ([]string, error) {
	return s.placeWorkload(ctx, in, actor, nil)
}

func (s *Service) PlaceImportedWorkload(ctx context.Context, in *rpc.WorkloadPlaceRequest, actor Actor) (map[string]string, error) {
	if !actor.CanEdit || actor.ID == "" || in.GetDay().GetDepartmentId() == 0 {
		return nil, denied()
	}
	blocked := make(map[string]string)
	_, err := s.placeWorkload(ctx, in, actor, blocked)
	return blocked, err
}

func (s *Service) placeWorkload(ctx context.Context, in *rpc.WorkloadPlaceRequest, actor Actor, blocked map[string]string) ([]string, error) {
	forDepartment := in.Day.GetDepartmentId() != 0
	assignRoom := forDepartment && in.RoomId != ""
	if !workloadUUID.MatchString(in.RequestId) || !forDepartment && in.RoomId == "" || in.StartMinute < 0 || in.StartMinute >= 1440 {
		return nil, invalid("выберите время и аудиторию")
	}
	canonical := proto.CloneOf(in)
	slices.Sort(canonical.SelectedDates)
	if len(canonical.Day.GetAdditionalWorkloads()) > 0 {
		refs := workloadRefs(canonical.Day)
		slices.SortFunc(refs, func(a, b *rpc.WorkloadRef) int { return cmp.Compare(a.GetId(), b.GetId()) })
		canonical.Day.WorkloadId, canonical.Day.Revision = refs[0].GetId(), refs[0].GetRevision()
		canonical.Day.AdditionalWorkloads = refs[1:]
	}
	data, err := proto.MarshalOptions{Deterministic: true}.Marshal(canonical)
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(append(append(data, 0), actor.ID...))
	groups, groupsErr := s.placementGroups(ctx, in.Day, forDepartment)
	var ids []string
	write := s.store.WriteWithRooms
	if blocked != nil || forDepartment && !assignRoom {
		write = s.store.Write
	}
	err = write(ctx, func(tx *storage.Storage) error {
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
		if groupsErr != nil {
			return groupsErr
		}
		view := roomPlacement
		if blocked != nil && assignRoom && len(in.Day.AdditionalWorkloads) > 0 {
			view = importedStream
		} else if assignRoom {
			view = hallPlacement
		} else if forDepartment {
			view = groupPlacement
		}
		p, err := loadPlacementPeriod(ctx, tx, in.Day, groups, view)
		if err != nil {
			return err
		}
		if !validTime(in.StartMinute, p.base.DurationMinutes) {
			return invalid("выберите время занятия")
		}
		dates, err := p.selectedDates(in.Day, in.SelectedDates)
		if err != nil {
			return err
		}
		if len(dates) > int(p.remaining/p.item.HoursPerClass) {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("остатка нагрузки недостаточно для выбранных дат"))
		}
		if p.base.DepartmentID != 0 {
			if err := bindSubject(ctx, tx, p.base.SubjectID, p.base.DepartmentID); err != nil {
				return err
			}
			if blocked != nil {
				p.importAuthor = actor.ID
			}
			if slot := p.groupSlot(dates, in.StartMinute, "", false, false); slot.Blocker != "" {
				return planConflict(slot.Blocker)
			}
		}
		if assignRoom {
			if blocked != nil {
				var rooms []models.Room
				if slices.Contains(s.lectureHallIDs, in.RoomId) {
					if view != importedStream && p.base.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE {
						return invalid("выберите общую пару или лекцию для зала")
					}
					rooms, err = tx.LectureHalls(ctx, []string{in.RoomId})
					p.base.LectureHallAssigned = true
				} else {
					rooms, err = tx.AssignedRooms(ctx, in.Day.DepartmentId)
				}
				if err != nil {
					return err
				}
				if err := p.loadPlacementRooms(ctx, tx, dates, rooms, groups); err != nil {
					return err
				}
			} else if err := p.loadLectureHalls(ctx, tx, dates, s.lectureHallIDs, groups); err != nil {
				return err
			}
		}
		room, exists := p.catalog.rooms[in.RoomId]
		if blocked != nil && in.RoomId != "" && (!exists || room.Site.Archived || room.SiteID == "" || room.Capacity <= 0 || room.Remote()) {
			return invalid("проверьте доступность и вместимость помещения для импорта")
		}
		if in.RoomId != "" && !exists {
			if assignRoom {
				return invalid("выберите зал из пула лекционных залов")
			}
			return invalid("выберите аудиторию и время занятия")
		}
		var seriesID, unassignedSeries *string
		if in.Day.Repeat != nil {
			id := newID()
			seriesID = &id
		}
		now := time.Now()
		var events []models.Event
		var placements []models.WorkloadPlacement
		for _, date := range dates {
			e := p.base
			if forDepartment && !assignRoom {
				e.Date, e.StartMinute = &date, &in.StartMinute
				if e.ExpectedAttendance == 0 {
					e.ExpectedAttendance = p.attendanceByDate[date].known
				}
			} else {
				var cell *rpc.WorkloadCell
				e, cell = p.cell(date, room, in.StartMinute, true)
				if len(cell.Blockers) > 0 {
					if blocked == nil {
						return connect.NewError(connect.CodeFailedPrecondition, errors.New(date.Format(time.DateOnly)+" — "+strings.Join(cell.Blockers, ". ")))
					}
					blocked[date.Format(time.DateOnly)] = strings.Join(cell.Blockers, ". ")
					if view == importedStream {
						continue
					}
					if unassignedSeries == nil {
						unassignedSeries = new(newID())
					}
					e.SeriesID, e.LectureHallAssigned = unassignedSeries, false
					setRoom(&e, nil)
				}
			}
			e.ID, e.Status, e.Revision, e.AuthorID, e.CreatedAt, e.UpdatedAt = newID(), draft, 1, actor.ID, now, now
			if e.SeriesID == nil {
				e.SeriesID = seriesID
			}
			events = append(events, e)
			ids = append(ids, e.ID)
			placements = append(placements, models.WorkloadPlacement{
				EventID: e.ID, WorkloadID: p.item.ID, Hours: p.item.HoursPerClass,
				RequestID: in.RequestId, RequestHash: digest[:], Ordinal: int32(len(placements)),
			})
		}
		if len(events) == 0 {
			return nil
		}
		if err := tx.InsertEvents(ctx, events); err != nil {
			return err
		}
		return tx.InsertPlacements(ctx, placements, p.items)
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
		allowUnlinked := in.AllowUnlinkedDraft && !in.Series
		event, err := tx.RemovalEvent(ctx, in.EventId, allowUnlinked)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if allowUnlinked {
				return connect.NewError(connect.CodeNotFound, errors.New("занятие в сетке не найдено"))
			}
			return connect.NewError(connect.CodeNotFound, errors.New("размещение занятия из реестра не найдено"))
		}
		if err != nil {
			return err
		}
		if event.CycleID != nil {
			return invalid("снимите размещение во вкладке циклов")
		}
		if curriculum.IsCycle(event.Type) && event.SeriesID != nil && !in.Series {
			return invalid("снимите все дни цикла или перенесите отдельный день")
		}
		if err := requireRevision(event, in.Revision, draft); err != nil {
			return err
		}
		if event.DeletedAt.Valid {
			return nil
		}
		events := []models.Event{event}
		if in.Series && event.SeriesID != nil {
			events, err = tx.Series(ctx, *event.SeriesID)
			if err != nil {
				return err
			}
			if slices.ContainsFunc(events, func(e models.Event) bool { return e.CycleID != nil }) {
				return invalid("снимите размещение во вкладке циклов")
			}
		}
		return unplaceEvents(ctx, tx, events, nil, Actor{}, "")
	})
}

func (s *Service) UnplaceGroupWeek(ctx context.Context, in *rpc.GroupWeekUnplaceRequest, actor Actor) (*rpc.GroupWeekUnplaceResponse, error) {
	if !validID(in.EventId) || in.Revision < 1 {
		return nil, invalid("укажите занятие и его ревизию")
	}
	reason := strings.TrimSpace(in.Reason)
	result := &rpc.GroupWeekUnplaceResponse{}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		anchor, err := tx.RemovalEvent(ctx, in.EventId, true)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("занятие в сетке не найдено"))
		}
		if err != nil {
			return err
		}
		if anchor.CycleID != nil {
			return invalid("снимите размещение во вкладке циклов")
		}
		events, err := tx.ActiveGridOccurrences(ctx, anchor)
		if err != nil {
			return err
		}
		if len(events) == 0 && anchor.Status == cancelled && anchor.Revision-1 == in.Revision && actor.CanPublish && reason != "" {
			replay, err := tx.CancellationRecorded(ctx, anchor.ID, in.Revision, actor.ID, reason)
			if err != nil || replay {
				return err
			}
		}
		status := draft
		if anchor.Status == published {
			status = published
		}
		if err := requireRevision(anchor, in.Revision, status); err != nil {
			return err
		}
		if anchor.DeletedAt.Valid && len(events) > 0 {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("занятие изменилось, обновите расписание"))
		}
		if slices.ContainsFunc(events, func(event models.Event) bool { return event.Status == published }) {
			if !actor.CanPublish {
				return connect.NewError(connect.CodePermissionDenied, errors.New("для снятия серии с опубликованными занятиями требуется право публикации"))
			}
			if reason == "" {
				result.RequiresCancellationReason = true
				return nil
			}
		}
		return unplaceEvents(ctx, tx, events, nil, actor, reason)
	})
	return result, err
}
