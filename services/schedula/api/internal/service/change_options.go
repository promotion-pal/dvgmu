package service

import (
	"context"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

func (s *Service) EventChangeOptions(ctx context.Context, in *rpc.ChangeOptionsFetchRequest, actor Actor, instructors func(context.Context, []string) ([]*pb.Instructor, error)) (*rpc.ChangeOptionsFetchResponse, error) {
	moving := in.Type == scheduleenum.ChangeType_CHANGE_TYPE_MOVE
	replacingRoom := in.Type == scheduleenum.ChangeType_CHANGE_TYPE_ROOM
	replacingInstructor := in.Type == scheduleenum.ChangeType_CHANGE_TYPE_INSTRUCTOR
	if !moving && !replacingRoom && !replacingInstructor {
		return nil, invalid("выберите тип изменения")
	}
	department := in.RequestingDepartmentId
	if in.DirectMove {
		if !actor.CanPublish || !moving || department != 0 {
			return nil, denied()
		}
	} else if !actor.CanCreateChange(&rpc.ChangeCreateRequest{Type: in.Type, RequestingDepartmentId: department}) {
		return nil, denied()
	}
	day, err := date(in.Date)
	if err != nil {
		return nil, err
	}
	result := &rpc.ChangeOptionsFetchResponse{}
	err = s.store.ReadWithRooms(ctx, func(tx *storage.Storage) error {
		before, err := eventByID(ctx, tx, in.EventId)
		if err != nil {
			return err
		}
		if before.IsMakeup() && (in.DirectMove || !canMoveMakeup(before, actor, in.Type, department)) {
			return denied()
		}
		if department != 0 {
			if before.DepartmentID != department || before.Subject.DepartmentID != department {
				return denied()
			}
		} else if !in.DirectMove && !actor.CanReviewChanges && !before.HasInstructor(actor.ID) {
			return denied()
		}
		if !before.Timed() || (before.Status != published && !(department != 0 && before.Status == draft)) {
			return invalid("занятие недоступно для изменения")
		}
		if before.CycleID != nil {
			if department != 0 && !slices.Contains(actor.CycleDepartments(), department) {
				return denied()
			}
			if in.DirectMove || !moving {
				return invalid("день цикла можно только перенести через заявку")
			}
		}
		if before.LectureHallAssigned && replacingRoom {
			return planConflict(lockedLectureHall)
		}
		if !moving && !day.Equal(*before.Date) {
			return invalid("укажите исходную дату занятия")
		}
		term, err := tx.Term(ctx, before.TermID)
		if err != nil {
			return err
		}
		if day.Before(term.DateFrom) || day.After(term.DateTo) || day.Weekday() == time.Sunday {
			return nil
		}
		if before.IsMakeup() {
			if err := checkMakeupDate(ctx, tx, before, day); err != nil {
				return err
			}
		}
		groups, err := s.changeGroups(ctx, before)
		if err != nil {
			return err
		}
		candidate := before
		candidate.Date = &day
		candidate, withinPeriod, err := changedSlotCandidate(ctx, tx, before, candidate, groups, in.Type)
		if err != nil || !withinPeriod {
			return err
		}
		dates := []time.Time{day}
		if before.CycleID != nil {
			if candidate.ExpectedAttendance == 0 {
				return nil
			}
			reserved, err := tx.CycleReservations(ctx, dates, audienceGroups(candidate.Audiences), nil, true)
			if err != nil {
				return err
			}
			if checkCycleOccupancy(candidate, reserved) != nil {
				return nil
			}
		}
		rows, err := tx.Availability(ctx, dates)
		if err != nil {
			return err
		}
		scope := requestSlotScope(department, true)
		if before.IsMakeup() || before.CycleID != nil {
			scope = departmentMoveSlots
		}
		scope.reportConflict = true
		occupied, err := tx.OccupiedEvents(ctx, dates, scope.includeDrafts)
		if err != nil {
			return err
		}
		c := catalogFromRows(rows)
		if c.holidays[day] != "" {
			return nil
		}
		if replacingInstructor {
			teachers, err := instructors(ctx, nil)
			if err != nil {
				return err
			}
			index := indexDay(occupied)
			var related []models.Event
			for _, teacher := range teachers {
				if before.HasInstructor(teacher.Id) {
					continue
				}
				candidate.InstructorID = teacher.Id
				related = index.relatedEvents(candidate, related)
				if !hasBlockingIssue(c.checkSlot(candidate, related, scope)) {
					result.Instructors = append(result.Instructors, teacher)
				}
			}
			return nil
		}
		rooms := []models.Room{before.Room}
		if department == 0 && before.CycleID == nil && !before.LectureHallAssigned {
			if before.IsMakeup() {
				rooms, err = tx.AssignedRooms(ctx, before.DepartmentID)
			} else {
				rooms, err = tx.Rooms(ctx)
			}
			if err != nil {
				return err
			}
			rooms = slices.DeleteFunc(rooms, func(room models.Room) bool {
				if replacingRoom && room.ID == before.Room.ID {
					return true
				}
				return !in.DirectMove && before.HasInstructor(actor.ID) && room.Remote() && room.ID != before.Room.ID
			})
		}
		c.changeRoomSlots(result, before, candidate, rooms, occupied, scope, in)
		return nil
	})
	return result, err
}

func (c catalog) changeRoomSlots(result *rpc.ChangeOptionsFetchResponse, before, candidate models.Event, rooms []models.Room, occupied []models.Event, scope slotScope, in *rpc.ChangeOptionsFetchRequest) {
	moving := in.Type == scheduleenum.ChangeType_CHANGE_TYPE_MOVE
	sameDay := candidate.Date.Equal(*before.Date)
	starts := []int32{*before.StartMinute}
	if moving {
		if !withinTeachingDay(*before.StartMinute, candidate.DurationMinutes) {
			starts = nil
		}
		for start := dayStart; start+candidate.DurationMinutes <= dayEnd; start += 5 {
			if start != *before.StartMinute {
				starts = append(starts, start)
			}
		}
		slices.Sort(starts)
	}
	index := indexDay(occupied)
	var related []models.Event
	timeOnly := in.RequestingDepartmentId != 0 || before.CycleID != nil
	slots := make([]*rpc.ChangeSlot, len(starts))
	for _, room := range rooms {
		candidate.Room, candidate.RoomID = room, nil
		if room.ID != "" {
			candidate.RoomID = &room.ID
		}
		candidate.Allocations = replacePrimaryRoom(before, room)
		candidate.MeetingPoint = before.MeetingPoint
		if candidate.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && room.ID != before.Room.ID && !room.Remote() {
			if !in.DirectMove {
				candidate.MeetingPoint = room.Site.Address
			} else if room.SiteID != before.Room.SiteID {
				candidate.MeetingPoint = strings.TrimSpace(room.Site.MeetingPoint)
			}
		}
		related = index.relatedEvents(candidate, related)
		occupiedRooms, _ := expandRooms(related)
		used := false
		for i, start := range starts {
			sameTime := sameDay && start == *before.StartMinute
			if !validTime(start, candidate.DurationMinutes) || moving && sameTime && room.ID == before.Room.ID {
				continue
			}
			if room.ID != "" && !room.Remote() && (start < room.OpensAt || start+candidate.DurationMinutes > room.ClosesAt) {
				continue
			}
			candidate.StartMinute = &starts[i]
			scope.groupBreak = moving && !sameTime
			if hasBlockingIssue(c.checkSlot(candidate, occupiedRooms, scope)) {
				continue
			}
			used = true
			if !moving {
				continue
			}
			if slots[i] == nil {
				slots[i] = &rpc.ChangeSlot{StartMinute: start}
			}
			if !timeOnly {
				slots[i].RoomIds = append(slots[i].RoomIds, room.ID)
			}
		}
		if used && !timeOnly {
			result.Rooms = append(result.Rooms, roomProto(room))
		}
	}
	for _, slot := range slots {
		if slot != nil {
			result.Slots = append(result.Slots, slot)
		}
	}
}
