package service

import (
	"cmp"
	"context"
	"maps"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const lockedLectureHall = "Лекционный зал закреплён отделом расписания"

func (s *Service) SetLectureHalls(ids []string) {
	s.lectureHallIDs = nil
	for _, id := range ids {
		if id = strings.TrimSpace(id); id != "" {
			s.lectureHallIDs = append(s.lectureHallIDs, id)
		}
	}
}

func (p *placementPeriod) loadLectureHalls(ctx context.Context, tx *storage.Storage, dates []time.Time, ids []string, groups []Group) error {
	if p.base.DepartmentID == 0 || p.base.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE {
		return invalid("лекционный зал можно закрепить только за лекцией кафедры")
	}
	rooms, err := tx.LectureHalls(ctx, ids)
	if err != nil || len(rooms) == 0 {
		return err
	}
	p.base.LectureHallAssigned = true
	return p.loadPlacementRooms(ctx, tx, dates, rooms, groups)
}

func (p *placementPeriod) loadPlacementRooms(ctx context.Context, tx *storage.Storage, dates []time.Time, rooms []models.Room, groups []Group) error {
	if err := p.loadRoomAvailability(ctx, tx, dates, rooms, audienceGroups(p.base.Audiences), nil); err != nil {
		return err
	}
	if p.attendanceByDate != nil {
		return nil
	}
	var err error
	p.attendanceByDate, err = loadPlacementAttendance(ctx, tx, dates, p.base.Audiences, groups)
	return err
}

func (p *placementPeriod) loadRoomAvailability(ctx context.Context, tx *storage.Storage, dates []time.Time, rooms []models.Room, groups, instructors []string) error {
	rows, err := tx.Availability(ctx, dates)
	if err != nil {
		return err
	}
	slices.SortStableFunc(rooms, func(a, b models.Room) int { return cmp.Compare(a.Capacity, b.Capacity) })
	rows.Rooms = rooms
	p.catalog = catalogFromRows(rows)
	var roomIDs []string
	for _, room := range rooms {
		roomIDs = append(roomIDs, room.ID)
	}
	occupied, err := tx.PlannerEvents(ctx, dates, groups, instructors, roomIDs)
	if err != nil {
		return err
	}
	p.setRoomOccupancy(occupied)
	return nil
}

func (s *Service) LectureHalls(ctx context.Context, in *rpc.LectureHallsFetchRequest) (*rpc.LectureHallsFetchResponse, error) {
	if len(in.Members) != 0 {
		if in.Day != nil || len(in.SelectedDates) > 0 || in.StartMinute != 0 {
			return nil, invalid("для поставленной лекции выберите только занятия")
		}
		return s.placedLectureHalls(ctx, in.Members, "")
	}
	if in.GetDay().GetDepartmentId() == 0 {
		return nil, invalid("выберите кафедру лекции")
	}
	groups, err := s.placementGroups(ctx, in.Day, true)
	if err != nil {
		return nil, err
	}
	out := &rpc.LectureHallsFetchResponse{}
	err = s.store.ReadWithRooms(ctx, func(tx *storage.Storage) error {
		p, err := loadPlacementPeriod(ctx, tx, in.Day, groups, hallPlacement)
		if err != nil {
			return err
		}
		dates, err := p.selectedDates(in.Day, in.SelectedDates)
		if err != nil {
			return err
		}
		if slot := p.groupSlot(dates, in.StartMinute, "", false, false); slot.Blocker != "" {
			return planConflict(slot.Blocker)
		}
		if err := p.loadLectureHalls(ctx, tx, dates, s.lectureHallIDs, groups); err != nil {
			return err
		}
		events := make([]models.Event, len(dates))
		for i, date := range dates {
			events[i] = p.base
			events[i].Date, events[i].StartMinute = &date, &in.StartMinute
		}
		return p.hallOptions(ctx, events, out)
	})
	return out, err
}

func (p placementPeriod) hallOptions(ctx context.Context, events []models.Event, out *rpc.LectureHallsFetchResponse) error {
	for _, room := range p.catalog.Rooms {
		if err := ctx.Err(); err != nil {
			return err
		}
		option := &rpc.LectureHallOption{Room: roomProto(room)}
		var blocked bool
		for _, event := range events {
			p.base = event
			_, cell := p.cell(*event.Date, room, *event.StartMinute, true)
			option.Dates = append(option.Dates, &rpc.WorkloadDate{Date: event.Date.Format(time.DateOnly), Blockers: cell.Blockers})
			blocked = blocked || len(cell.Blockers) > 0
		}
		out.Options = append(out.Options, option)
		if !blocked && out.RecommendedRoomId == "" {
			out.RecommendedRoomId = room.ID
		}
	}
	return nil
}

func placedLectures(ctx context.Context, tx *storage.Storage, refs []*rpc.WorkloadRef) ([]models.Event, error) {
	first, err := eventByID(ctx, tx, refs[0].GetId())
	if err != nil {
		return nil, err
	}
	if err := requireRevision(first, refs[0].GetRevision(), draft); err != nil {
		return nil, err
	}
	events := []models.Event{first}
	if len(refs) > 1 && first.SeriesID != nil {
		events, err = tx.Series(ctx, *first.SeriesID)
		if err != nil {
			return nil, err
		}
		selected := make(map[string]bool, len(refs))
		for _, ref := range refs {
			selected[ref.GetId()] = true
		}
		events = slices.DeleteFunc(events, func(e models.Event) bool { return !selected[e.ID] })
	}
	if !sameMembers(events, refs) {
		return nil, planConflict("проверьте даты одной серии и обновите шахматку")
	}
	for i := range events {
		e := &events[i]
		if !e.Timed() || e.DepartmentID == 0 || e.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE || e.CycleID != nil {
			return nil, invalid("лекционный зал можно закрепить только за поставленной лекцией кафедры")
		}
		if i > 0 && e.Date.Equal(*events[i-1].Date) {
			return nil, invalid("выберите одну лекцию на каждую дату")
		}
		e.LectureHallAssigned = true
		e.Allocations = nil
		maps.DeleteFunc(e.SharedResources, func(key string, _ []string) bool { return strings.HasPrefix(key, "room/") })
	}
	return events, nil
}

func (s *Service) AssignLectureHall(ctx context.Context, in *rpc.LectureHallAssignRequest) error {
	if in.RoomId == "" || !slices.Contains(s.lectureHallIDs, in.RoomId) {
		return invalid("выберите зал из пула лекционных залов")
	}
	_, err := s.placedLectureHalls(ctx, in.Members, in.RoomId)
	return err
}

func (s *Service) placedLectureHalls(ctx context.Context, refs []*rpc.WorkloadRef, roomID string) (*rpc.LectureHallsFetchResponse, error) {
	if len(refs) == 0 || len(refs) > 370 {
		return nil, invalid("выберите даты лекции")
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	run, ids := s.store.ReadWithRooms, s.lectureHallIDs
	if roomID != "" {
		run, ids = s.store.WriteWithRooms, []string{roomID}
	}
	out := &rpc.LectureHallsFetchResponse{}
	err = run(ctx, func(tx *storage.Storage) error {
		events, err := placedLectures(ctx, tx, refs)
		if err != nil {
			return err
		}
		rooms, err := tx.LectureHalls(ctx, ids)
		if err != nil {
			return err
		}
		if roomID != "" && len(rooms) == 0 {
			return invalid("выберите зал из пула лекционных залов")
		}
		if err := refreshAttendance(ctx, tx, groups, events); err != nil {
			return err
		}
		var dates []time.Time
		var audiences []models.Audience
		var instructors []string
		for _, e := range events {
			dates = append(dates, *e.Date)
			audiences = append(audiences, e.Audiences...)
			instructors = append(instructors, e.InstructorIDs()...)
		}
		var p placementPeriod
		if err := p.loadRoomAvailability(ctx, tx, dates, rooms, audienceGroups(audiences), instructors); err != nil {
			return err
		}
		if roomID == "" {
			return p.hallOptions(ctx, events, out)
		}
		for _, e := range events {
			p.base = e
			next, cell := p.cell(*e.Date, rooms[0], *e.StartMinute, true)
			if len(cell.Blockers) > 0 {
				return planConflict(e.Date.Format("02.01") + " · " + cell.Blockers[0])
			}
			next.Revision++
			if err := tx.UpdateEvent(ctx, &next); err != nil {
				return err
			}
		}
		return nil
	})
	return out, err
}
