package service

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	enums "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func checkMakeupDate(ctx context.Context, tx *storage.Storage, event models.Event, day time.Time) error {
	if event.MakeupSemester == 0 || event.Date != nil && day.Equal(*event.Date) {
		return nil
	}
	year, err := tx.Term(ctx, event.TermID)
	if err != nil {
		return err
	}
	period, err := tx.MakeupPeriod(ctx, year, event.DepartmentID, event.MakeupSemester)
	if err != nil {
		return err
	}
	if day.Before(period.DateFrom) || day.After(period.DateTo) {
		return invalid(fmt.Sprintf("выберите дату в пределах семестра отработки с %s по %s", period.DateFrom.Format("02.01.2006"), period.DateTo.Format("02.01.2006")))
	}
	return nil
}

func (s *Service) makeupBoard(ctx context.Context, in *rpc.DepartmentBoardFetchRequest, out *rpc.DepartmentBoardFetchResponse) (*rpc.DepartmentBoardFetchResponse, error) {
	rooms, err := s.store.AssignedRooms(ctx, in.DepartmentId)
	if err != nil {
		return nil, err
	}
	if in.Semester != 0 {
		year, err := s.store.Term(ctx, in.TermId)
		if err != nil {
			return nil, err
		}
		period, err := s.store.MakeupPeriod(ctx, year, in.DepartmentId, in.Semester)
		if err != nil {
			return nil, err
		}
		out.SemesterFrom = period.DateFrom.Format(time.DateOnly)
		out.SemesterTo = period.DateTo.Format(time.DateOnly)
	}
	out.AcademicDurations = AcademicDurations()
	for _, room := range rooms {
		if !room.Remote() {
			out.Rooms = append(out.Rooms, roomProto(room))
		}
	}
	events, err := s.store.DepartmentMakeups(ctx, in.TermId, in.DepartmentId, in.Semester)
	if err != nil {
		return nil, err
	}
	names := make(map[string]string)
	for _, teacher := range out.Instructors {
		names[teacher.Id] = teacher.Name
	}
	for _, event := range events {
		item := eventSnapshot(event, event.Status)
		item.InstructorName = names[event.InstructorID]
		out.Makeups = append(out.Makeups, item)
	}
	return out, nil
}

func (s *Service) DepartmentMakeup(ctx context.Context, in *rpc.DepartmentMakeupRequest, actor Actor, teachers []*pb.Instructor) (*rpc.DepartmentMakeupResponse, error) {
	if !IsDepartment(in.DepartmentId) || !slices.Contains(actor.AssignmentDepartments, in.DepartmentId) {
		return nil, denied()
	}
	if in.InstructorId == "" || !slices.ContainsFunc(teachers, func(t *pb.Instructor) bool { return t.Id == in.InstructorId }) {
		return nil, invalid("выберите преподавателя своей кафедры")
	}
	if in.Hours < 1 || int(in.Hours) > len(AcademicDurations()) {
		return nil, invalid("выберите от 1 до 5 академических часов")
	}
	duration := AcademicDurations()[in.Hours-1]
	grid := in.GridWeek != 0 || len(in.GridStarts) != 0
	if in.Recurrence < enums.Recurrence_RECURRENCE_WEEKLY || in.Recurrence > enums.Recurrence_RECURRENCE_EVEN {
		return nil, invalid("выберите повторение отработок")
	}
	starts := []int32{in.StartMinute}
	if grid {
		if in.GridWeek < in.StartWeek || len(in.GridStarts) == 0 || len(in.GridStarts) > 32 || in.Weekday != 0 || in.StartMinute != 0 || in.Confirmation != "" {
			return nil, invalid("для просмотра сетки выберите неделю и от 1 до 32 вариантов начала без подтверждения")
		}
		starts = slices.Clone(in.GridStarts)
		slices.Sort(starts)
		starts = slices.Compact(starts)
	}
	for _, start := range starts {
		if start < dayStart || start > dayEnd-duration || start%5 != 0 {
			return nil, invalid("выберите начало отработки в пределах учебного дня с шагом 5 минут")
		}
	}
	run := s.store.ReadWithRooms
	if in.Confirmation != "" {
		run = s.store.WriteWithRooms
	}
	out := &rpc.DepartmentMakeupResponse{DurationMinutes: duration}
	err := run(ctx, func(tx *storage.Storage) error {
		term, err := tx.Term(ctx, in.TermId)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return invalid("выберите семестр")
		}
		if err != nil {
			return err
		}
		year := term
		if term.AcademicYear != 0 {
			if in.Semester != 1 && in.Semester != 2 {
				return invalid("выберите семестр отработки")
			}
			term, err = tx.MakeupPeriod(ctx, year, in.DepartmentId, in.Semester)
			if err != nil {
				return err
			}
		} else if in.Semester != 0 {
			return invalid("выберите учебный год для отработки")
		}
		if in.StartWeek < 1 || in.StartWeek > academicWeek(term.DateTo, term.DateFrom) {
			return invalid("выберите неделю начала в пределах семестра")
		}
		rooms, err := tx.AssignedRooms(ctx, in.DepartmentId)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(rooms, func(r models.Room) bool { return r.ID == in.RoomId && !r.Remote() })
		if i < 0 {
			return invalid("выберите аудиторию своей кафедры")
		}
		base := models.Event{
			AuthorID: actor.ID, Revision: 1, Status: published, Type: enums.EventType_EVENT_TYPE_MAKEUP,
			TermID: term.ID, MakeupSemester: in.Semester, DepartmentID: in.DepartmentId, InstructorID: in.InstructorId, Audiences: []models.Audience{},
			DurationMinutes: duration, Recurrence: in.Recurrence, RoomID: &rooms[i].ID, Room: rooms[i],
		}
		events, err := makeupCandidates(term, base, in, starts)
		if err != nil {
			return err
		}
		out.Groups, err = tx.InstructorGroups(ctx, year, in.InstructorId, in.Semester)
		if err != nil {
			return err
		}
		available, err := assessMakeups(ctx, tx, term, events, out)
		if err != nil || grid {
			return err
		}
		if len(available) > 0 {
			hash := sha256.New()
			encoder := json.NewEncoder(hash)
			encoder.Encode([]any{in.DepartmentId, in.TermId, in.Semester, in.InstructorId, in.RoomId, in.StartWeek, in.Recurrence, in.Weekday, in.StartMinute, in.Hours})
			encoder.Encode(out)
			out.Confirmation = fmt.Sprintf("%x", hash.Sum(nil))
		}
		if in.Confirmation == "" {
			return nil
		}
		if in.Confirmation != out.Confirmation {
			return planConflict("расписание изменилось, проверьте доступность групп и дат заново")
		}
		return tx.InsertEvents(ctx, available)
	})
	return out, err
}

func makeupCandidates(term models.Term, base models.Event, in *rpc.DepartmentMakeupRequest, starts []int32) ([]models.Event, error) {
	if in.GridWeek != 0 {
		if in.GridWeek > academicWeek(term.DateTo, term.DateFrom) {
			return nil, invalid("выберите неделю в пределах семестра")
		}
		first := monday(term.DateFrom).AddDate(0, 0, int(in.GridWeek-1)*7)
		if !matchesRecurrence(first, term.DateFrom, in.Recurrence) {
			return nil, invalid("неделя не соответствует выбранной чётности")
		}
		var events []models.Event
		for offset := range 6 {
			day := first.AddDate(0, 0, offset)
			if day.Before(term.DateFrom) || day.After(term.DateTo) {
				continue
			}
			for _, start := range starts {
				base.Date, base.StartMinute = &day, &start
				events = append(events, base)
			}
		}
		return events, nil
	}
	if in.Weekday < 1 || in.Weekday > 6 {
		return nil, invalid("выберите учебный день")
	}
	first := monday(term.DateFrom).AddDate(0, 0, int(in.StartWeek-1)*7+int(in.Weekday)-1)
	if first.Before(term.DateFrom) {
		first = first.AddDate(0, 0, 7)
	}
	if !matchesRecurrence(first, term.DateFrom, in.Recurrence) {
		first = first.AddDate(0, 0, 7)
	}
	if first.After(term.DateTo) {
		return nil, invalid("до конца семестра нет дат с таким днём недели и повторением")
	}
	base.ID, base.Date = newID(), &first
	return expand(base, &pb.Series{Recurrence: in.Recurrence, DateTo: term.DateTo.Format(time.DateOnly),
		Slots: []*pb.WeeklySlot{{Weekday: in.Weekday, StartMinute: in.StartMinute, DurationMinutes: base.DurationMinutes}}}, term)
}

func assessMakeups(ctx context.Context, tx *storage.Storage, term models.Term, events []models.Event, out *rpc.DepartmentMakeupResponse) ([]models.Event, error) {
	if len(events) == 0 {
		return nil, nil
	}
	var dates []time.Time
	for _, event := range events {
		dates = append(dates, *event.Date)
	}
	dates = slices.Compact(dates)
	rows, err := tx.Availability(ctx, dates)
	if err != nil {
		return nil, err
	}
	c := catalogFromRows(rows)
	occupied, err := tx.PlannerEvents(ctx, dates, out.Groups, events[0].InstructorIDs(), []string{events[0].Room.ID})
	if err != nil {
		return nil, err
	}
	byDate := eventsByDate(occupied)
	var available []models.Event
	for _, event := range events {
		day := &rpc.MakeupDay{StartMinute: *event.StartMinute, Date: event.Date.Format(time.DateOnly), Week: academicWeek(*event.Date, term.DateFrom)}
		others := byDate[*event.Date]
		busy := make(map[string]bool)
		for _, other := range others {
			if eventsOverlap(event, other) {
				for _, a := range other.Audiences {
					busy[a.Group] = true
				}
			}
		}
		for _, group := range out.Groups {
			if busy[group] {
				day.BusyGroups = append(day.BusyGroups, group)
			}
		}
		for _, issue := range c.checkSlot(event, others, departmentMoveSlots) {
			if issue.Type != enums.IssueType_ISSUE_TYPE_TRAVEL_NORM_MISSING {
				day.Blocker = issue.Message
				break
			}
		}
		if day.Blocker == "" {
			available = append(available, event)
		}
		out.Days = append(out.Days, day)
	}
	return available, nil
}

func (s *Service) upcomingMakeups(ctx context.Context, actor Actor) ([]*pb.Event, error) {
	if !actor.Student {
		return nil, denied()
	}
	from, _ := date(time.Now().In(s.location).Format(time.DateOnly))
	events, err := s.store.StudentMakeups(ctx, from, actor.Groups)
	if err != nil || len(events) == 0 {
		return nil, err
	}
	memberships, err := s.scheduleMemberships(ctx, actor)
	if err != nil {
		return nil, err
	}
	var dates []time.Time
	for _, event := range events {
		dates = append(dates, *event.Date)
	}
	lessons, err := s.store.StudentLessons(ctx, slices.Compact(dates), actor.Groups)
	if err != nil {
		return nil, err
	}
	byDate := eventsByDate(lessons)
	var result []*pb.Event
	for _, event := range events {
		item := eventSnapshot(event, event.Status)
		for _, other := range byDate[*event.Date] {
			if !eventsOverlap(event, other) || len(personalEvent(other, actor, memberships).Audiences) == 0 {
				continue
			}
			warning := "Пересекается с занятием «" + other.Title() + "» · " + clock(*other.StartMinute) + "–" + clock(other.EndMinute())
			if !slices.Contains(item.AssignmentWarnings, warning) {
				item.AssignmentWarnings = append(item.AssignmentWarnings, warning)
			}
		}
		result = append(result, item)
	}
	return result, nil
}
