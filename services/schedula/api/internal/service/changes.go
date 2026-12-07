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

func (s *Service) CreateChange(ctx context.Context, in *rpc.ChangeCreateRequest, actor Actor) (*rpc.ChangeCreateResponse, error) {
	if !actor.CanCreateChange(in) {
		return nil, denied()
	}
	result := &rpc.ChangeCreateResponse{}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return nil, invalid("укажите причину изменения")
	}
	var groups []Group
	if in.Type != scheduleenum.ChangeType_CHANGE_TYPE_CANCEL {
		var err error
		groups, err = s.groups(ctx)
		if err != nil {
			return nil, err
		}
	}
	err := s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		before, err := eventByID(ctx, tx, in.EventId)
		if err != nil {
			return err
		}
		department := in.RequestingDepartmentId != 0
		expectedStatus := published
		if department {
			if before.DepartmentID != in.RequestingDepartmentId || before.Subject.DepartmentID != in.RequestingDepartmentId {
				return denied()
			}
			if in.RoomId != "" || in.MeetingPoint != "" || in.InstructorId != "" {
				return invalid("кафедра может изменить только дату и время занятия")
			}
			if before.Status == draft {
				expectedStatus = draft
			}
		} else if !actor.CanReviewChanges && (!actor.Teacher || !before.HasInstructor(actor.ID)) {
			return denied()
		}
		routed := !department && isMove(in.Type) && actor.Teacher && before.HasInstructor(actor.ID)
		if err := requireRevision(before, in.Revision, expectedStatus); err != nil {
			return err
		}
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
		if routed && after.Room.Remote() && after.Room.ID != before.Room.ID {
			return invalid("выберите очную аудиторию")
		}
		if department && before.Status == draft {
			after.SeriesID, after.Recurrence = nil, scheduleenum.Recurrence_RECURRENCE_UNSPECIFIED
		}
		if after.Status != cancelled {
			result.Issues, err = checkChangedSlot(ctx, tx, before, &after, groups, in.Type, requestSlotScope(in.RequestingDepartmentId, false))
			if err != nil || hasBlockingIssue(result.Issues) {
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
			ID: newID(), RequestingDepartmentID: in.RequestingDepartmentId, EventID: before.ID, EventRevision: before.Revision, Type: in.Type, Status: pending,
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
		if routed {
			change.ReviewRoute = transferReviewRoute(actor, before, groups)
		}
		if err := tx.InsertChange(ctx, change); err != nil {
			return err
		}
		result.Change = accessibleChange(*change, actor)
		return nil
	})
	return result, err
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
	after, err := c.event(input)
	if err != nil {
		return after, err
	}
	after.DepartmentID, after.Recurrence = before.DepartmentID, before.Recurrence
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
	if len(current.ReviewRoute) == 0 && !in.Approve && decision == "" {
		return nil, invalid("укажите причину отклонения")
	}
	var groups []Group
	write := s.store.Write
	if in.Approve && current.After.Status != cancelled {
		groups, err = s.groups(ctx)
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
		forward := in.Approve && (step.Stage == departmentStage || step.Stage == deaneryStage)
		now := time.Now()
		status := rejected
		if in.Approve {
			e, err := eventByID(ctx, tx, change.EventID)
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
				current, err := c.event(details)
				if err != nil {
					return err
				}
				current.ID, current.DepartmentID, current.Status = next.ID, next.DepartmentID, next.Status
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
				if err != nil || hasBlockingIssue(result.Issues) {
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
	if !isMove(kind) || after.Date == nil {
		return check(ctx, tx, attendance(*after, groups), scope)
	}
	if kind == scheduleenum.ChangeType_CHANGE_TYPE_MOVE {
		scope.groupBreak = true
	}
	workloads, err := tx.WorkloadsForEvent(ctx, before.ID)
	if err != nil {
		return nil, err
	}
	if !withinWorkloadPeriods(*after.Date, workloads) {
		return nil, invalid("дата выходит за период нагрузки")
	}
	if after.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE {
		return check(ctx, tx, attendance(*after, groups), scope)
	}
	roster, err := loadPlacementAttendance(ctx, tx, []time.Time{*after.Date}, after.Audiences, groups)
	if err != nil {
		return nil, err
	}
	count := roster[*after.Date]
	after.ExpectedAttendance = movedLectureAttendance(before, count)
	return check(ctx, tx, *after, scope)
}

func movedLectureAttendance(before models.Event, roster placementAttendance) int32 {
	if before.AttendanceOverride == nil && before.ExpectedAttendance > 0 {
		return max(before.ExpectedAttendance, roster.known)
	}
	if before.AttendanceOverride != nil && *before.AttendanceOverride > 0 {
		return max(*before.AttendanceOverride, roster.known)
	}
	if len(roster.missing) > 0 {
		return 0
	}
	return roster.known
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
		if err := requireRevision(before, in.Revision, published); err != nil {
			return err
		}
		input := eventSnapshot(before, published).Details
		if input.Date == in.Date && input.GetStartMinute() == *in.StartMinute && input.RoomId == in.RoomId {
			return invalid("выберите другую дату, время или аудиторию")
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
		result.Issues, err = checkChangedSlot(ctx, tx, before, &after, groups, scheduleenum.ChangeType_CHANGE_TYPE_MOVE, withDraftSlots)
		if err != nil || hasBlockingIssue(result.Issues) {
			return err
		}
		after.ChangeType = scheduleenum.ChangeType_CHANGE_TYPE_MOVE
		result.Event, err = applyPublicationChange(ctx, tx, before, after, actor, reason)
		return err
	})
	return result, err
}

func (s *Service) CancelEvent(ctx context.Context, in *rpc.EventCancelRequest, actor Actor) (*rpc.EventCancelResponse, error) {
	if !actor.CanPublish {
		return nil, denied()
	}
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
	if err := tx.InsertChange(ctx, &models.Change{
		ID: newID(), EventID: before.ID, EventRevision: before.Revision, Type: after.ChangeType, Status: approved,
		Before: before, After: after, Reason: reason, AuthorID: actor.ID, SubmittedAt: now, DecidedAt: &now,
	}); err != nil {
		return nil, err
	}
	return eventSnapshot(after, after.Status), nil
}
