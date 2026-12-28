package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const (
	pending  = scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING
	approved = scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED
	rejected = scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED
)

func (s *Service) CreateChange(ctx context.Context, in *rpc.ChangeCreateRequest, actor Actor, lookup InstructorDepartmentsFetch) (*rpc.ChangeCreateResponse, error) {
	if !actor.CanCreateChange(in) {
		return nil, denied()
	}
	result := &rpc.ChangeCreateResponse{}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return nil, invalid("укажите причину изменения")
	}
	if in.Type == slotChange {
		return s.createSlotChange(ctx, in, actor, lookup, reason)
	}
	if in.SlotDetails != nil {
		return nil, invalid("параметры нового события допустимы только в заявке на слот")
	}
	before, err := changeSource(ctx, s.store, in, actor)
	if err != nil {
		return nil, err
	}
	if before.CycleID != nil {
		return s.createCycleChange(ctx, in, actor, reason)
	}
	if in.WholeCycle {
		return nil, invalid("выберите день цикла")
	}
	kind := in.Type
	if kind == scheduleenum.ChangeType_CHANGE_TYPE_MOVE && before.Date != nil && in.Date == before.Date.Format(time.DateOnly) &&
		before.StartMinute != nil && in.StartMinute != nil && *before.StartMinute == *in.StartMinute && in.RoomId != "" {
		kind = scheduleenum.ChangeType_CHANGE_TYPE_ROOM
	}
	instructorDepartments, err := reviewInstructorDepartments(ctx, lookup, actor, before, kind, in.InstructorId)
	if err != nil {
		return nil, err
	}
	groups, err := s.changeGroups(ctx, before)
	if err != nil {
		return nil, err
	}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		before, err := changeSource(ctx, tx, in, actor)
		if err != nil {
			return err
		}
		department := in.RequestingDepartmentId != 0
		teacherRequest := !department && actor.Teacher && before.HasInstructor(actor.ID)
		var c catalog
		if in.Type != scheduleenum.ChangeType_CHANGE_TYPE_CANCEL {
			c, err = eventCatalog(ctx, tx, before.TermID, before.SubjectID, before.Room.ID, in.RoomId)
			if err != nil {
				return err
			}
		}
		after, err := proposedEvent(before, in, c)
		if err != nil {
			return err
		}
		after.ChangeType = kind
		if teacherRequest && isMove(in.Type) && after.Room.Remote() && after.Room.ID != before.Room.ID {
			return invalid("выберите очную аудиторию")
		}
		if department && before.Status == draft {
			after.SeriesID, after.Recurrence = nil, scheduleenum.Recurrence_RECURRENCE_UNSPECIFIED
		}
		if after.Status != cancelled {
			result.Issues, err = checkChangedSlot(ctx, tx, before, &after, groups, kind, requestSlotScope(in.RequestingDepartmentId, false))
			if err != nil || len(result.Issues) > 0 {
				return err
			}
		}
		alreadyPending, err := tx.PendingChange(ctx, before.ID)
		if err != nil {
			return err
		}
		if alreadyPending != nil {
			if alreadyPending.EventRevision == before.Revision {
				return connect.NewError(connect.CodeAlreadyExists, errors.New("по занятию уже есть заявка на согласовании"))
			}
			if err := tx.RejectStaleChange(ctx, alreadyPending.ID); err != nil {
				return err
			}
		}
		change := &models.Change{
			ID: newID(), RequestingDepartmentID: in.RequestingDepartmentId, EventID: new(before.ID), EventRevision: before.Revision, Type: kind, Status: pending,
			Before: before, After: after, Reason: reason, AuthorID: actor.ID, AuthorName: actor.Name, SubmittedAt: time.Now(),
		}
		if department && before.SeriesID != nil {
			dates, err := tx.DepartmentSeriesDates(ctx, before)
			if err != nil {
				return err
			}
			for _, date := range dates {
				change.SeriesDates = append(change.SeriesDates, date.Format(time.DateOnly))
			}
		}
		if before.IsMakeup() {
			change.ReviewRoute = departmentReviewSteps([]int32{before.DepartmentID}, 0)
		} else {
			roomDepartments, err := reviewRoomDepartments(ctx, tx, after, kind)
			if err != nil {
				return err
			}
			route := departmentReviewSteps(slices.Concat(roomDepartments, instructorDepartments), in.RequestingDepartmentId)
			if len(route) == 0 && teacherRequest {
				departments := actor.Departments
				if IsDepartment(before.Subject.DepartmentID) {
					departments = []int32{before.Subject.DepartmentID}
				}
				route = departmentReviewSteps(departments, 0)
			}
			if department && len(route) > 0 {
				change.ReviewRoute = append(route, models.ChangeReviewStep{Stage: schedulingStage, Scopes: []int32{}})
			} else if teacherRequest || len(route) > 0 {
				change.ReviewRoute = transferReviewRoute(route, before, groups, true)
			}
		}
		if err := tx.InsertChange(ctx, change); err != nil {
			return err
		}
		result.Change = accessibleChange(*change, actor)
		return nil
	})
	return result, err
}

func canMoveMakeup(event models.Event, actor Actor, kind scheduleenum.ChangeType, department int32) bool {
	return actor.Teacher && event.HasInstructor(actor.ID) && isMove(kind) && department == 0 && IsDepartment(event.DepartmentID)
}

func changeSource(ctx context.Context, store *storage.Storage, in *rpc.ChangeCreateRequest, actor Actor) (models.Event, error) {
	event, err := eventByID(ctx, store, in.EventId)
	if err != nil {
		return event, err
	}
	expectedStatus := published
	if event.IsMakeup() && !canMoveMakeup(event, actor, in.Type, in.RequestingDepartmentId) {
		return event, denied()
	}
	if department := in.RequestingDepartmentId; department != 0 {
		if event.DepartmentID != department || event.Subject.DepartmentID != department {
			return event, denied()
		}
		if in.RoomId != "" || in.MeetingPoint != "" || in.InstructorId != "" {
			return event, invalid("кафедра может изменить только дату и время занятия")
		}
		if event.Status == draft {
			expectedStatus = draft
		}
	} else if !actor.CanReviewChanges && (!actor.Teacher || !event.HasInstructor(actor.ID)) {
		return event, denied()
	}
	return event, requireRevision(event, in.Revision, expectedStatus)
}

func (s *Service) changeGroups(ctx context.Context, event models.Event) ([]Group, error) {
	if event.IsMakeup() {
		return nil, nil
	}
	return s.groups(ctx)
}

func reviewInstructorDepartments(ctx context.Context, lookup InstructorDepartmentsFetch, actor Actor, event models.Event, kind scheduleenum.ChangeType, replacement string) ([]int32, error) {
	if event.IsMakeup() || kind == scheduleenum.ChangeType_CHANGE_TYPE_ROOM || lookup == nil {
		return nil, nil
	}
	if kind == scheduleenum.ChangeType_CHANGE_TYPE_INSTRUCTOR || kind == slotChange {
		return lookup(ctx, strings.TrimSpace(replacement), true)
	}
	var departments []int32
	for _, id := range event.InstructorIDs() {
		if id == actor.ID {
			departments = append(departments, actor.Departments...)
			continue
		}
		linked, err := lookup(ctx, id, false)
		if err != nil {
			return nil, err
		}
		departments = append(departments, linked...)
	}
	return departments, nil
}

func (c catalog) changedEvent(before models.Event, input *pb.EventInput) (models.Event, error) {
	if !before.IsMakeup() {
		return c.event(input)
	}
	return c.withSlot(before, input, c.terms[before.TermID])
}

func proposedEvent(before models.Event, in *rpc.ChangeCreateRequest, c catalog) (models.Event, error) {
	input := eventSnapshot(before, before.Status).Details
	switch in.Type {
	case scheduleenum.ChangeType_CHANGE_TYPE_MOVE:
		if in.Date == "" || in.StartMinute == nil {
			return models.Event{}, invalid("укажите новую дату и время")
		}
		if in.Date == input.Date && in.GetStartMinute() == input.GetStartMinute() && (in.RoomId == "" || in.RoomId == input.RoomId) {
			return models.Event{}, invalid("измените дату, время или аудиторию занятия")
		}
		input.Date, input.StartMinute = in.Date, in.StartMinute
		if in.RoomId != "" && in.RoomId != input.RoomId {
			input.RoomId, input.MeetingPoint = in.RoomId, in.MeetingPoint
		}
	case scheduleenum.ChangeType_CHANGE_TYPE_INSTRUCTOR:
		instructor := strings.TrimSpace(in.InstructorId)
		if instructor == "" || instructor == input.InstructorId {
			return models.Event{}, invalid("выберите другого преподавателя")
		}
		input.InstructorId = instructor
	case scheduleenum.ChangeType_CHANGE_TYPE_ROOM:
		if in.RoomId == "" || in.RoomId == input.RoomId {
			return models.Event{}, invalid("выберите другую площадку")
		}
		input.RoomId, input.MeetingPoint = in.RoomId, in.MeetingPoint
	case scheduleenum.ChangeType_CHANGE_TYPE_CANCEL:
		before.Status, before.ChangeType = cancelled, in.Type
		before.Revision++
		return before, nil
	default:
		return models.Event{}, invalid("выберите тип изменения")
	}
	after, err := c.changedEvent(before, input)
	if err != nil {
		return after, err
	}
	after.DepartmentID, after.Recurrence = before.DepartmentID, before.Recurrence
	after.LectureHallAssigned = before.LectureHallAssigned
	after.SharedResources = before.SharedResources
	after.OtherInstructors = slices.DeleteFunc(slices.Clone(before.OtherInstructors), func(id string) bool { return id == after.InstructorID })
	after.Allocations = replacePrimaryRoom(before, after.Room)
	after.AttendanceOverride = before.AttendanceOverride
	after.ID, after.Status, after.SeriesID = before.ID, before.Status, before.SeriesID
	after.CreatedAt, after.AuthorID, after.UpdatedAt = before.CreatedAt, before.AuthorID, before.UpdatedAt
	after.ChangeType, after.Revision = in.Type, before.Revision+1
	return after, nil
}

func (s *Service) DecideChange(ctx context.Context, in *rpc.ChangeDecideRequest, actor Actor) (*rpc.ChangeDecideResponse, error) {
	if !actor.CanReviewChanges && !actor.CanReviewTransfers {
		return nil, denied()
	}
	if !validID(in.Id) {
		return nil, invalid("некорректный идентификатор заявки")
	}
	result := &rpc.ChangeDecideResponse{}
	decision := strings.TrimSpace(in.Decision)
	current, err := s.store.Change(ctx, in.Id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("заявка не найдена"))
	}
	if err != nil {
		return nil, err
	}
	if err := requireChangeDecision(current, actor, in.ReviewStep); err != nil {
		return nil, err
	}
	if !in.Approve && decision == "" {
		return nil, invalid("укажите причину отклонения")
	}
	var groups []Group
	write := s.store.Write
	if in.Approve && current.After.Status != cancelled {
		groups, err = s.changeGroups(ctx, current.Before)
		if err != nil {
			return nil, err
		}
		write = s.store.WriteWithRooms
	}
	err = write(ctx, func(tx *storage.Storage) error {
		change, err := tx.Change(ctx, in.Id)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeNotFound, errors.New("заявка не найдена"))
		}
		if err != nil {
			return err
		}
		if err := requireChangeDecision(change, actor, in.ReviewStep); err != nil {
			return err
		}
		step := currentReview(change)
		forward := in.Approve && int(change.ReviewStep)+1 < len(change.ReviewRoute)
		now := time.Now()
		status := rejected
		if in.Approve && change.Type == slotChange {
			result.Issues, err = approveSlotChange(ctx, tx, &change, groups, actor, forward, now)
			if err != nil || len(result.Issues) > 0 {
				return err
			}
		} else if in.Approve && len(change.CycleEvents) > 0 {
			result.Issues, err = approveCycleChange(ctx, tx, &change, groups, forward, now)
			if err != nil || len(result.Issues) > 0 {
				return err
			}
		} else if in.Approve {
			e, err := eventByID(ctx, tx, *change.EventID)
			if err != nil {
				return err
			}
			if err := requireRevision(e, change.EventRevision, change.Before.Status); err != nil {
				return err
			}
			next := change.After
			next.AttendanceOverride = e.AttendanceOverride
			if next.Status != cancelled {
				details := eventSnapshot(next, next.Status).Details
				roomIDs := []string{details.RoomId}
				for _, allocation := range next.Allocations {
					roomIDs = append(roomIDs, allocation.RoomID)
				}
				c, err := eventCatalog(ctx, tx, next.TermID, next.SubjectID, roomIDs...)
				if err != nil {
					return err
				}
				current, err := c.changedEvent(e, details)
				if err != nil {
					return err
				}
				current.ID, current.DepartmentID, current.Status = next.ID, next.DepartmentID, next.Status
				current.LectureHallAssigned = e.LectureHallAssigned
				current.OtherInstructors, current.SharedResources, current.Allocations = next.OtherInstructors, next.SharedResources, next.Allocations
				for i, a := range current.Allocations {
					r, ok := c.rooms[a.RoomID]
					if !ok {
						return invalid("аудитория больше недоступна")
					}
					current.Allocations[i].Room = r
				}
				scope := requestSlotScope(change.RequestingDepartmentID, !forward)
				scope.hideDraftConflicts = !actor.CanSeeDrafts()
				result.Issues, err = checkChangedSlot(ctx, tx, e, &current, groups, change.Type, scope)
				next.ExpectedAttendance = current.ExpectedAttendance
				if err != nil || len(result.Issues) > 0 {
					return err
				}
			}
			if !forward {
				next.UpdatedAt = now
				if err := tx.UpdateEvent(ctx, &next); err != nil {
					return err
				}
				change.After = next
			}
		}
		if in.Approve {
			status = approved
		}
		if step.Stage != 0 {
			change.Reviews = append(change.Reviews, models.ChangeReview{
				Stage: step.Stage, ReviewerID: actor.ID, ReviewerName: actor.Name, DecidedAt: now, Approve: in.Approve, Comment: decision,
			})
		}
		if forward {
			change.ReviewStep++
		} else {
			change.Status = status
			change.ReviewerID, change.DecidedAt, change.Decision = actor.ID, &now, decision
		}
		if err := tx.DecideChange(ctx, &change); err != nil {
			return err
		}
		result.Change = accessibleChange(change, actor)
		return nil
	})
	return result, err
}

func (s *Service) History(ctx context.Context, eventID string, actor Actor) ([]*pb.Change, error) {
	if !actor.CanOpenChangeQueue() {
		return nil, denied()
	}
	if !validID(eventID) {
		return nil, invalid("некорректный идентификатор занятия")
	}
	history, err := s.store.Changes(ctx, eventID, changeAccess(actor))
	if err != nil {
		return nil, err
	}
	var result []*pb.Change
	for _, change := range history {
		result = append(result, accessibleChange(change, actor))
	}
	return result, nil
}

// Check the proposed slot against the current roster and persist the same count we checked.
func checkChangedSlot(ctx context.Context, tx *storage.Storage, before models.Event, after *models.Event, groups []Group, kind scheduleenum.ChangeType, scope slotScope) ([]*pb.Issue, error) {
	if before.IsMakeup() {
		if !after.Timed() {
			return nil, invalid("укажите дату и время отработки")
		}
		if err := checkMakeupDate(ctx, tx, before, *after.Date); err != nil {
			return nil, err
		}
		departments, err := tx.RoomDepartments(ctx, []string{after.Room.ID})
		if err != nil {
			return nil, err
		}
		if after.Room.Remote() || len(departments) != 1 || departments[0] != before.DepartmentID {
			return nil, invalid("выберите аудиторию кафедры для отработки")
		}
		return check(ctx, tx, *after, departmentMoveSlots)
	}
	if before.LectureHallAssigned && (after.RoomID == nil || *after.RoomID != *before.RoomID) {
		return nil, planConflict(lockedLectureHall)
	}
	candidate, withinPeriod, err := changedSlotCandidate(ctx, tx, before, *after, groups, kind)
	if err != nil {
		return nil, err
	}
	if !withinPeriod {
		return nil, invalid("дата выходит за период нагрузки")
	}
	if isMove(kind) && after.Date != nil {
		after.ExpectedAttendance = candidate.ExpectedAttendance
	}
	scope.move = kind == scheduleenum.ChangeType_CHANGE_TYPE_MOVE
	if scope.move && (!before.Timed() || !after.Timed() ||
		!before.Date.Equal(*after.Date) || *before.StartMinute != *after.StartMinute) {
		scope.groupBreak = true
	}
	return check(ctx, tx, candidate, scope)
}

func changedSlotCandidate(ctx context.Context, tx *storage.Storage, before, after models.Event, groups []Group, kind scheduleenum.ChangeType) (models.Event, bool, error) {
	if before.IsMakeup() {
		return after, true, nil
	}
	if !isMove(kind) || after.Date == nil {
		return attendance(after, groups), true, nil
	}
	workloads, err := tx.WorkloadsForEvent(ctx, before.ID)
	if err != nil {
		return after, false, err
	}
	if !withinWorkloadPeriods(*after.Date, workloads) {
		return after, false, nil
	}
	roster, err := loadPlacementAttendance(ctx, tx, []time.Time{*after.Date}, after.Audiences, groups)
	if err != nil {
		return after, false, err
	}
	after.ExpectedAttendance = datedAttendance(before, roster[*after.Date])
	return after, true, nil
}

func (s *Service) MoveEvent(ctx context.Context, in *rpc.EventMoveRequest, actor Actor) (*rpc.EventMoveResponse, error) {
	if !actor.CanPublish {
		return nil, denied()
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" || in.Date == "" || in.StartMinute == nil || in.RoomId == "" {
		return nil, invalid("укажите дату, время, аудиторию и причину переноса")
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	result := &rpc.EventMoveResponse{}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		before, err := eventByID(ctx, tx, in.EventId)
		if err != nil {
			return err
		}
		if before.IsMakeup() {
			return denied()
		}
		if before.CycleID != nil {
			return invalid("перенесите день цикла через заявку")
		}
		if err := requireRevision(before, in.Revision, published); err != nil {
			return err
		}
		input := eventSnapshot(before, published).Details
		kind := scheduleenum.ChangeType_CHANGE_TYPE_MOVE
		if input.Date == in.Date && input.GetStartMinute() == *in.StartMinute {
			if input.RoomId == in.RoomId {
				return invalid("выберите другую дату, время или аудиторию")
			}
			kind = scheduleenum.ChangeType_CHANGE_TYPE_ROOM
		}
		c, err := eventCatalog(ctx, tx, before.TermID, before.SubjectID, in.RoomId)
		if err != nil {
			return err
		}
		input.Date, input.StartMinute, input.RoomId = in.Date, in.StartMinute, in.RoomId
		slot, err := c.event(input)
		if err != nil {
			return err
		}
		after := before
		after.Allocations = replacePrimaryRoom(before, slot.Room)
		after.Date, after.StartMinute, after.RoomID, after.Room = slot.Date, slot.StartMinute, slot.RoomID, slot.Room
		if after.Type == scheduleenum.EventType_EVENT_TYPE_CLINICAL_CYCLE && before.Room.SiteID != after.Room.SiteID {
			after.MeetingPoint = strings.TrimSpace(after.Room.Site.MeetingPoint)
			if after.Room.Site.Clinical && after.MeetingPoint == "" {
				return invalid("укажите точку сбора новой клинической базы в справочнике площадок")
			}
		}
		result.Issues, err = checkChangedSlot(ctx, tx, before, &after, groups, kind, withDraftSlots)
		if err != nil || len(result.Issues) > 0 {
			return err
		}
		after.ChangeType = kind
		result.Event, err = applyPublicationChange(ctx, tx, before, after, actor, reason)
		return err
	})
	return result, err
}

func (s *Service) CancelEvent(ctx context.Context, in *rpc.EventCancelRequest, actor Actor) (*rpc.EventCancelResponse, error) {
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return nil, invalid("укажите причину отмены занятия")
	}
	result := &rpc.EventCancelResponse{}
	err := s.store.Write(ctx, func(tx *storage.Storage) error {
		before, err := eventByID(ctx, tx, in.EventId)
		if err != nil {
			return err
		}
		if !actor.CanPublish && (!before.IsMakeup() || !slices.Contains(actor.AssignmentDepartments, before.DepartmentID)) {
			return denied()
		}
		if before.CycleID != nil {
			return invalid("снимите размещение во вкладке циклов")
		}
		if before.Status == cancelled && in.Revision == before.Revision-1 {
			replay, err := tx.CancellationRecorded(ctx, before.ID, in.Revision, actor.ID, reason)
			if err != nil {
				return err
			}
			if replay {
				result.Event = eventSnapshot(before, cancelled)
				result.Workload, err = eventWorkload(ctx, tx, before.ID)
				return err
			}
		}
		if err := requireRevision(before, in.Revision, published); err != nil {
			return err
		}
		after := before
		after.Status, after.ChangeType = cancelled, scheduleenum.ChangeType_CHANGE_TYPE_CANCEL
		result.Event, err = applyPublicationChange(ctx, tx, before, after, actor, reason)
		if err != nil {
			return err
		}
		if err := tx.RejectChangesForRemovedEvents(ctx, []string{before.ID}, nil, "Занятие отменено. "+reason); err != nil {
			return err
		}
		result.Workload, err = eventWorkload(ctx, tx, before.ID)
		return err
	})
	return result, err
}

func applyPublicationChange(ctx context.Context, tx *storage.Storage, before, after models.Event, actor Actor, reason string) (*pb.Event, error) {
	now := time.Now()
	after.Revision++
	after.UpdatedAt = now
	if err := tx.UpdateEvent(ctx, &after); err != nil {
		return nil, err
	}
	if after.Status == published {
		if err := tx.RejectChangesForUpdatedEvent(ctx, before); err != nil {
			return nil, err
		}
	}
	if err := tx.InsertChange(ctx, &models.Change{
		ID: newID(), EventID: new(before.ID), EventRevision: before.Revision, Type: after.ChangeType, Status: approved,
		Before: before, After: after, Reason: reason, AuthorID: actor.ID, AuthorName: actor.Name, SubmittedAt: now, DecidedAt: &now,
	}); err != nil {
		return nil, err
	}
	return eventSnapshot(after, after.Status), nil
}
