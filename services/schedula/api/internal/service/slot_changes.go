package service

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const slotChange = scheduleenum.ChangeType_CHANGE_TYPE_SLOT

func IsSlotEventType(kind scheduleenum.EventType) bool {
	switch kind {
	case scheduleenum.EventType_EVENT_TYPE_EXAM, scheduleenum.EventType_EVENT_TYPE_CONSULTATION,
		scheduleenum.EventType_EVENT_TYPE_RETAKE, scheduleenum.EventType_EVENT_TYPE_GIA:
		return true
	default:
		return false
	}
}

func slotProposalScope(hideDraftConflicts bool) slotScope {
	return slotScope{includeDrafts: true, groupBreak: true, proposal: true, hideDraftConflicts: hideDraftConflicts}
}

func slotAttendance(requested int32, roster placementAttendance) int32 {
	if requested == 0 && len(roster.missing) > 0 {
		return 0
	}
	return max(requested, roster.known)
}

func (s *Service) createSlotChange(ctx context.Context, in *rpc.ChangeCreateRequest, actor Actor, lookup InstructorDepartmentsFetch, reason string) (*rpc.ChangeCreateResponse, error) {
	if in.EventId != "" || in.Revision != 0 || !IsSlotEventType(in.SlotDetails.GetType()) {
		return nil, invalid("выберите тип нового события учебной аттестации")
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	instructorDepartments, err := reviewInstructorDepartments(ctx, lookup, actor, models.Event{}, slotChange, in.SlotDetails.InstructorId)
	if err != nil {
		return nil, err
	}
	result := &rpc.ChangeCreateResponse{}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		event, issues, err := checkProposedSlot(ctx, tx, in.SlotDetails, groups, actor)
		result.Issues = issues
		if err != nil || hasBlockingIssue(issues) {
			return err
		}
		slices.SortFunc(event.Audiences, func(a, b models.Audience) int {
			return cmp.Or(cmp.Compare(a.Course, b.Course), cmp.Compare(a.Group, b.Group), cmp.Compare(a.Subgroup, b.Subgroup))
		})
		similar, err := tx.PendingSlotChanges(ctx, actor.ID, event)
		if err != nil {
			return err
		}
		for _, change := range similar {
			other := change.After
			if event.SubjectID == other.SubjectID && event.InstructorID == other.InstructorID &&
				event.Type == other.Type && event.DurationMinutes == other.DurationMinutes && slices.Equal(event.Audiences, other.Audiences) {
				return connect.NewError(connect.CodeAlreadyExists, errors.New("по этому слоту уже есть ваша заявка на согласовании"))
			}
		}
		roomDepartments, err := reviewRoomDepartments(ctx, tx, event, slotChange)
		if err != nil {
			return err
		}
		route := departmentReviewSteps(slices.Concat(roomDepartments, instructorDepartments), 0)
		if len(route) == 0 {
			route = departmentReviewSteps([]int32{event.DepartmentID}, 0)
		}
		requireSchedulingReview := !actor.CanEdit && !actor.CanReviewChanges
		change := models.Change{
			ID: newID(), EventRevision: 1, Type: slotChange, Status: pending,
			After: event, Reason: reason, AuthorID: actor.ID, AuthorName: actor.Name, SubmittedAt: time.Now(),
			ReviewRoute: transferReviewRoute(route, event, groups, requireSchedulingReview),
		}
		if err := tx.InsertChange(ctx, &change); err != nil {
			return err
		}
		result.Change = accessibleChange(change, actor)
		return nil
	})
	return result, err
}

func checkProposedSlot(ctx context.Context, tx *storage.Storage, input *pb.EventInput, groups []Group, actor Actor) (models.Event, []*pb.Issue, error) {
	c, err := eventCatalog(ctx, tx, input.TermId, input.SubjectId, input.RoomId)
	if err != nil {
		return models.Event{}, nil, err
	}
	event, err := c.event(input)
	if err != nil {
		return event, nil, err
	}
	if !event.Timed() || event.RoomID == nil || event.Room.Remote() || event.InstructorID == "" {
		return event, nil, invalid("укажите дату, время, очную аудиторию и преподавателя")
	}
	roster, err := loadPlacementAttendance(ctx, tx, []time.Time{*event.Date}, event.Audiences, groups)
	if err != nil {
		return event, nil, err
	}
	event.DepartmentID = event.Subject.DepartmentID
	event.AttendanceOverride = new(input.ExpectedAttendance)
	event.ExpectedAttendance = slotAttendance(input.ExpectedAttendance, roster[*event.Date])
	issues, err := check(ctx, tx, event, slotProposalScope(!actor.CanSeeDrafts()))
	return event, issues, err
}

func approveSlotChange(ctx context.Context, tx *storage.Storage, change *models.Change, groups []Group, actor Actor, forward bool, now time.Time) ([]*pb.Issue, error) {
	details := eventSnapshot(change.After, change.After.Status).Details
	details.ExpectedAttendance = *change.After.AttendanceOverride
	event, issues, err := checkProposedSlot(ctx, tx, details, groups, actor)
	if err != nil || hasBlockingIssue(issues) || forward {
		return issues, err
	}
	event.ID, event.Revision, event.Status = newID(), change.EventRevision, published
	event.AuthorID, event.CreatedAt, event.UpdatedAt = change.AuthorID, now, now
	if err := tx.InsertEvents(ctx, []models.Event{event}); err != nil {
		return nil, err
	}
	change.EventID, change.After = &event.ID, event
	return issues, nil
}
