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
		rows, err := tx.Availability(ctx, dates)
		if err != nil {
			return err
		}
		scope := requestSlotScope(department, true)
		if before.IsMakeup() {
			scope = departmentMoveSlots
		}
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
			for _, teacher := range teachers {
				if before.HasInstructor(teacher.Id) {
					continue
				}
				candidate.InstructorID = teacher.Id
				if !hasBlockingIssue(c.checkSlot(candidate, occupied, scope)) {
					result.Instructors = append(result.Instructors, teacher)
				}
			}
			return nil
		}
		rooms := []models.Room{before.Room}
		if department == 0 && !before.LectureHallAssigned {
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
		from, to := int32(0), int32(1440)
		if scope.departmentMove {
			from, to = dayStart, dayEnd
		}
		for start := from; start+candidate.DurationMinutes <= to; start += 5 {
			if start != *before.StartMinute {
				starts = append(starts, start)
			}
		}
		slices.Sort(starts)
	}
	used := make(map[string]bool)
	for _, start := range starts {
		if !validTime(start, candidate.DurationMinutes) {
			continue
		}
		sameTime := sameDay && start == *before.StartMinute
		candidateScope := scope
		candidateScope.groupBreak = moving && !sameTime
		slot := &rpc.ChangeSlot{StartMinute: start}
		candidate.StartMinute = &start
		for _, room := range rooms {
			if moving && sameTime && room.ID == before.Room.ID {
				continue
			}
			if room.ID != "" && !room.Remote() && (start < room.OpensAt || start+candidate.DurationMinutes > room.ClosesAt) {
				continue
			}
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
			if hasBlockingIssue(c.checkSlot(candidate, occupied, candidateScope)) {
				continue
			}
			if in.RequestingDepartmentId != 0 {
				result.Slots = append(result.Slots, slot)
				break
			}
			used[room.ID] = true
			slot.RoomIds = append(slot.RoomIds, room.ID)
		}
		if in.RequestingDepartmentId == 0 && moving && len(slot.RoomIds) > 0 {
			result.Slots = append(result.Slots, slot)
		}
	}
	for _, room := range rooms {
		if used[room.ID] {
			result.Rooms = append(result.Rooms, roomProto(room))
		}
	}
}
