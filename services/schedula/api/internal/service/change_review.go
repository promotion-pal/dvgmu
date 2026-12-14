package service

import (
	"context"
	"errors"
	"maps"
	"slices"
	"time"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const (
	departmentStage = scheduleenum.ChangeStage_CHANGE_STAGE_DEPARTMENT
	deaneryStage    = scheduleenum.ChangeStage_CHANGE_STAGE_DEANERY
	schedulingStage = scheduleenum.ChangeStage_CHANGE_STAGE_SCHEDULING
)

type InstructorDepartmentsFetch func(context.Context, string, bool) ([]int32, error)

func isMove(kind scheduleenum.ChangeType) bool {
	return kind == scheduleenum.ChangeType_CHANGE_TYPE_MOVE || kind == scheduleenum.ChangeType_CHANGE_TYPE_ROOM
}

func (a Actor) CanCreateChange(in *rpc.ChangeCreateRequest) bool {
	if in.Type == slotChange {
		return in.RequestingDepartmentId == 0 && a.CanFindSlots
	}
	if in.RequestingDepartmentId != 0 {
		return in.Type == scheduleenum.ChangeType_CHANGE_TYPE_MOVE && slices.Contains(a.AssignmentDepartments, in.RequestingDepartmentId)
	}
	return a.CanRequestChange()
}

func departmentReviewSteps(departments []int32, requestingDepartment int32) []models.ChangeReviewStep {
	departments = slices.Clone(departments)
	slices.Sort(departments)
	var route []models.ChangeReviewStep
	for _, department := range slices.Compact(departments) {
		if department != requestingDepartment && IsDepartment(department) {
			route = append(route, models.ChangeReviewStep{Stage: departmentStage, Scopes: []int32{department}})
		}
	}
	return route
}

func transferReviewRoute(route []models.ChangeReviewStep, event models.Event, groups []Group, requireSchedulingReview bool) []models.ChangeReviewStep {
	faculties := make(map[int32]bool)
	for _, audience := range event.Audiences {
		known := false
		for _, group := range groups {
			if group.Code == audience.Group && group.Course == audience.Course && group.Faculty > 0 {
				faculties[group.Faculty] = true
				known = true
			}
		}
		if !known {
			faculties[0] = true
		}
	}
	for _, faculty := range slices.Sorted(maps.Keys(faculties)) {
		scopes := []int32{}
		if faculty > 0 {
			scopes = append(scopes, faculty)
		}
		route = append(route, models.ChangeReviewStep{Stage: deaneryStage, Scopes: scopes})
	}
	if requireSchedulingReview {
		route = append(route, models.ChangeReviewStep{Stage: schedulingStage, Scopes: []int32{}})
	}
	return route
}

func reviewRoomDepartments(ctx context.Context, tx *storage.Storage, event models.Event, kind scheduleenum.ChangeType) ([]int32, error) {
	switch kind {
	case scheduleenum.ChangeType_CHANGE_TYPE_INSTRUCTOR:
		return nil, nil
	case scheduleenum.ChangeType_CHANGE_TYPE_ROOM:
		return tx.RoomDepartments(ctx, []string{event.Room.ID})
	default:
		var rooms []string
		for _, room := range event.RoomUses() {
			rooms = append(rooms, room.RoomID)
		}
		return tx.RoomDepartments(ctx, rooms)
	}
}

func currentReview(change models.Change) models.ChangeReviewStep {
	if change.ReviewStep < 0 || int(change.ReviewStep) >= len(change.ReviewRoute) {
		return models.ChangeReviewStep{}
	}
	return change.ReviewRoute[change.ReviewStep]
}

func changeAccess(actor Actor) storage.ChangeAccess {
	access := storage.ChangeAccess{UserID: actor.ID, Office: actor.CanReviewChanges, Review: actor.CanReviewChanges || actor.CanReviewTransfers}
	if actor.CanReviewTransfers {
		access.Departments, access.Faculties = actor.Departments, actor.ReviewFaculties
	}
	return access
}

func canDecideChange(change models.Change, actor Actor) bool {
	step := currentReview(change)
	if len(change.ReviewRoute) == 0 {
		return actor.CanReviewChanges
	}
	if actor.ID == change.AuthorID || step.Stage == 0 {
		return false
	}
	if step.Stage == schedulingStage || len(step.Scopes) == 0 {
		return actor.CanReviewChanges
	}
	access := changeAccess(actor)
	scopes := access.Departments
	if step.Stage == deaneryStage {
		scopes = access.Faculties
	}
	return slices.ContainsFunc(step.Scopes, func(id int32) bool { return slices.Contains(scopes, id) })
}

func reviewStepNumber(change models.Change) int32 {
	if len(change.ReviewRoute) == 0 {
		return 0
	}
	return change.ReviewStep + 1
}

func requireChangeDecision(change models.Change, actor Actor, step int32) error {
	if !canDecideChange(change, actor) {
		return denied()
	}
	if change.Status != pending || reviewStepNumber(change) != step {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("заявка уже обработана на этом этапе"))
	}
	return nil
}

func accessibleChange(change models.Change, actor Actor) *pb.Change {
	result := changeProto(change)
	result.ReviewStep = reviewStepNumber(change)
	result.CanDecide = change.Status == pending && canDecideChange(change, actor)
	if change.Status == pending {
		result.Stage = currentReview(change).Stage
	}
	for _, step := range change.ReviewRoute {
		result.ReviewRoute = append(result.ReviewRoute, step.Stage)
	}
	for _, review := range change.Reviews {
		result.Reviews = append(result.Reviews, &pb.ChangeReview{
			Stage: review.Stage, ReviewerId: review.ReviewerID, ReviewerName: review.ReviewerName,
			DecidedAt: review.DecidedAt.UTC().Format(time.RFC3339), Approve: review.Approve, Comment: review.Comment,
		})
	}
	return result
}

func (s *Service) ChangeQueue(ctx context.Context, in *rpc.ChangeQueueFetchRequest, actor Actor) (*rpc.ChangeQueueFetchResponse, error) {
	if dep := in.RequestingDepartmentId; dep != nil {
		if *dep == 0 && !actor.CanReviewChanges || *dep != 0 && !slices.Contains(actor.AssignmentDepartments, *dep) {
			return nil, denied()
		}
	} else if !actor.CanOpenChangeQueue() {
		return nil, denied()
	}
	if in.Offset < 0 || in.Status != nil && (*in.Status < pending || *in.Status > rejected) {
		return nil, invalid("проверьте параметры списка заявок")
	}
	const limit = 30
	rows, err := s.store.ChangeQueue(ctx, changeAccess(actor), in.RequestingDepartmentId, in.Status, int(in.Offset), limit+1)
	if err != nil {
		return nil, err
	}
	result := &rpc.ChangeQueueFetchResponse{HasMore: len(rows) > limit}
	for _, change := range rows[:min(limit, len(rows))] {
		result.Changes = append(result.Changes, accessibleChange(change, actor))
	}
	return result, nil
}

func (s *Service) ChangeOptions(ctx context.Context, in *rpc.ChangeOptionsFetchRequest, actor Actor) (*rpc.ChangeOptionsFetchResponse, error) {
	if !actor.Teacher {
		return nil, denied()
	}
	dayDate, err := date(in.Date)
	if err != nil || dayDate.Weekday() == time.Sunday {
		return nil, invalid("выберите дату занятия")
	}
	events, err := s.store.ChangeEvents(ctx, dayDate, actor.ID)
	if err != nil {
		return nil, err
	}
	result := &rpc.ChangeOptionsFetchResponse{}
	for _, event := range events {
		item := eventSnapshot(event, published)
		item.InstructorName = actor.Name
		result.Events = append(result.Events, item)
	}
	if len(events) > 0 && !in.EventsOnly {
		if err := s.store.RefreshRooms(ctx); err != nil {
			return nil, err
		}
		rooms, err := s.store.Rooms(ctx)
		if err != nil {
			return nil, err
		}
		for _, room := range rooms {
			if !room.Remote() {
				result.Rooms = append(result.Rooms, roomProto(room))
			}
		}
	}
	return result, nil
}
