package grpc

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/service"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type Handler struct {
	service   *service.Service
	users     mdmconnect.UserServiceClient
	directory mdmconnect.UserDirectoryServiceClient
	log       *slog.Logger
}

func New(s *service.Service, users mdmconnect.UserServiceClient, directory mdmconnect.UserDirectoryServiceClient, log *slog.Logger) *Handler {
	return &Handler{service: s, users: users, directory: directory, log: log}
}

func (h *Handler) ScheduleFetch(ctx context.Context, req *connect.Request[rpc.ScheduleFetchRequest]) (*connect.Response[rpc.ScheduleFetchResponse], error) {
	actor := actorFromContext(ctx)
	result, err := h.service.Schedule(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	if err := h.nameCalendarInstructors(ctx, slices.Concat(result.Events, result.Transfers, result.UpcomingMoves, result.UpcomingMakeups)); err != nil {
		return nil, err
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) CalendarEventFetch(ctx context.Context, req *connect.Request[rpc.CalendarEventFetchRequest]) (*connect.Response[rpc.CalendarEventFetchResponse], error) {
	event, err := h.service.CalendarEvent(ctx, req.Msg.GetEventId(), actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	if err := h.nameCalendarInstructors(ctx, []*pb.Event{event}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&rpc.CalendarEventFetchResponse{Event: event}), nil
}

func (h *Handler) nameCalendarInstructors(ctx context.Context, events []*pb.Event) error {
	names := make(map[string]string)
	for _, event := range events {
		for _, t := range event.AssignedInstructors {
			names[t.Id] = ""
		}
	}
	if len(names) == 0 {
		return nil
	}
	if err := h.loadInstructorNames(ctx, names); err != nil {
		return err
	}
	for _, event := range events {
		labels := make([]string, 0, len(event.AssignedInstructors))
		for _, t := range event.AssignedInstructors {
			t.Name = names[t.Id]
			if t.Name != "" {
				labels = append(labels, t.Name)
			}
		}
		event.InstructorName = strings.Join(labels, ", ")
	}
	return nil
}

func (h *Handler) loadInstructorNames(ctx context.Context, names map[string]string) error {
	if len(names) == 0 {
		return nil
	}
	instructors, err := h.instructors(ctx, slices.Sorted(maps.Keys(names)))
	if err != nil {
		return err
	}
	for _, instructor := range instructors {
		names[instructor.Id] = instructor.Name
	}
	return nil
}

func (h *Handler) PublicScheduleFetch(ctx context.Context, req *connect.Request[rpc.PublicScheduleFetchRequest]) (*connect.Response[rpc.PublicScheduleFetchResponse], error) {
	result, err := h.service.PublicSchedule(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) TermFetch(ctx context.Context, req *connect.Request[rpc.TermFetchRequest]) (*connect.Response[rpc.TermFetchResponse], error) {
	terms, err := h.service.Terms(ctx, req.Msg.GetDate())
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.TermFetchResponse{Terms: terms}), nil
}

func (h *Handler) HolidayFetch(ctx context.Context, req *connect.Request[rpc.HolidayFetchRequest]) (*connect.Response[rpc.HolidayFetchResponse], error) {
	holidays, err := h.service.Holidays(ctx, req.Msg.GetDateFrom(), req.Msg.GetDateTo())
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.HolidayFetchResponse{Holidays: holidays}), nil
}

func (h *Handler) CatalogFetch(ctx context.Context, req *connect.Request[rpc.CatalogFetchRequest]) (*connect.Response[rpc.CatalogFetchResponse], error) {
	actor := actorFromContext(ctx)
	filtered := req.Msg.CoursePlan != nil || req.Msg.DepartmentId != 0
	if filtered && (req.Msg.DepartmentRoomsOnly || req.Msg.Projection != rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("фильтры дисциплин доступны только для SUBJECTS"))
	}
	if req.Msg.GetDepartmentRoomsOnly() {
		if err := require(actor.CanReadRoomDirectory); err != nil {
			return nil, err
		}
		rooms, err := h.service.DepartmentRooms(ctx)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(&rpc.CatalogFetchResponse{DepartmentRooms: rooms}), nil
	}
	if err := require(actor.CanReadCatalog() && (req.Msg.CoursePlan == nil || actor.CanEdit)); err != nil {
		return nil, err
	}
	if req.Msg.Projection != rpc.CatalogProjection_CATALOG_PROJECTION_UNSPECIFIED {
		result, err := h.service.ProjectCatalog(ctx, actor, req.Msg)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(result), nil
	}
	result, err := h.service.CatalogOptions(ctx, actor, req.Msg.GetSummaryOnly())
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	result.Instructors, err = h.instructors(ctx, nil)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) CatalogSave(ctx context.Context, req *connect.Request[rpc.CatalogSaveRequest]) (*connect.Response[rpc.CatalogSaveResponse], error) {
	if err := require(actorFromContext(ctx).CanEditCatalog); err != nil {
		return nil, err
	}
	if req.Msg.SubjectsCreateOnly {
		if req.Msg.SubgroupAssignment != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("добавляйте дисциплины отдельно"))
		}
		result, err := h.service.CreateSubjects(ctx, req.Msg.Catalog)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(result), nil
	}
	if assignment := req.Msg.SubgroupAssignment; assignment != nil {
		if req.Msg.Catalog != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("сохраните назначение подгруппы отдельно"))
		}
		id, group, err := enrollmentForAssignment(ctx, h.directory, assignment.RecordBook, assignment.Group)
		if err != nil {
			return nil, err
		}
		if err := h.service.AssignSubgroup(ctx, id, group, assignment); err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(&rpc.CatalogSaveResponse{}), nil
	}
	result, err := h.service.SaveCatalogWithSync(ctx, req.Msg.Catalog)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) SubjectDelete(ctx context.Context, req *connect.Request[rpc.SubjectDeleteRequest]) (*connect.Response[rpc.SubjectDeleteResponse], error) {
	if err := require(actorFromContext(ctx).CanEditCatalog); err != nil {
		return nil, err
	}
	if err := h.service.DeleteSubject(ctx, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.SubjectDeleteResponse{}), nil
}

func (h *Handler) HolidayDelete(ctx context.Context, req *connect.Request[rpc.HolidayDeleteRequest]) (*connect.Response[rpc.HolidayDeleteResponse], error) {
	if err := require(actorFromContext(ctx).CanEditCatalog); err != nil {
		return nil, err
	}
	if err := h.service.DeleteHoliday(ctx, req.Msg.TermId, req.Msg.Date); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.HolidayDeleteResponse{}), nil
}

func (h *Handler) EventSave(ctx context.Context, req *connect.Request[rpc.EventSaveRequest]) (*connect.Response[rpc.EventSaveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit); err != nil {
		return nil, err
	}
	if err := h.checkInstructor(ctx, req.Msg.GetDetails().GetInstructorId(), nil); err != nil {
		return nil, err
	}
	events, err := h.service.Save(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.EventSaveResponse{Events: events}), nil
}

func (h *Handler) CompletenessFetch(ctx context.Context, req *connect.Request[rpc.CompletenessFetchRequest]) (*connect.Response[rpc.CompletenessFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanViewReports); err != nil {
		return nil, err
	}
	gaps, err := h.service.Completeness(ctx, req.Msg.TermId)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.CompletenessFetchResponse{Gaps: gaps}), nil
}

func (h *Handler) EventCheckFetch(ctx context.Context, req *connect.Request[rpc.EventCheckFetchRequest]) (*connect.Response[rpc.EventCheckFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit || actor.CanPublish); err != nil {
		return nil, err
	}
	issues, err := h.service.Check(ctx, req.Msg.Id)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.EventCheckFetchResponse{Issues: issues}), nil
}

func (h *Handler) EventPublish(ctx context.Context, req *connect.Request[rpc.EventPublishRequest]) (*connect.Response[rpc.EventPublishResponse], error) {
	if err := require(actorFromContext(ctx).CanPublish); err != nil {
		return nil, err
	}
	result, err := h.service.Publish(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) SlotsFetch(ctx context.Context, req *connect.Request[rpc.SlotsFetchRequest]) (*connect.Response[rpc.SlotsFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanFindSlots); err != nil {
		return nil, err
	}
	if (!actor.CanEdit || req.Msg.ForProposal) && !service.IsSlotEventType(req.Msg.GetDetails().GetType()) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("выберите тип события учебной аттестации"))
	}
	result, err := h.service.Slots(ctx, req.Msg, actor.CanEdit)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) ChangeCreate(ctx context.Context, req *connect.Request[rpc.ChangeCreateRequest]) (*connect.Response[rpc.ChangeCreateResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanCreateChange(req.Msg)); err != nil {
		return nil, err
	}
	result, err := h.service.CreateChange(ctx, req.Msg, actor, h.instructorDepartments)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) ChangeDecide(ctx context.Context, req *connect.Request[rpc.ChangeDecideRequest]) (*connect.Response[rpc.ChangeDecideResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanReviewChanges || actor.CanReviewTransfers); err != nil {
		return nil, err
	}
	result, err := h.service.DecideChange(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) ChangeHistoryFetch(ctx context.Context, req *connect.Request[rpc.ChangeHistoryFetchRequest]) (*connect.Response[rpc.ChangeHistoryFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanOpenChangeQueue()); err != nil {
		return nil, err
	}
	changes, err := h.service.History(ctx, req.Msg.EventId, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	if err := h.nameChangeInstructors(ctx, changes); err != nil {
		return nil, err
	}
	return connect.NewResponse(&rpc.ChangeHistoryFetchResponse{Changes: changes}), nil
}

func (h *Handler) ChangeQueueFetch(ctx context.Context, req *connect.Request[rpc.ChangeQueueFetchRequest]) (*connect.Response[rpc.ChangeQueueFetchResponse], error) {
	result, err := h.service.ChangeQueue(ctx, req.Msg, actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	if err := h.nameChangeInstructors(ctx, result.Changes); err != nil {
		return nil, err
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) nameChangeInstructors(ctx context.Context, changes []*pb.Change) error {
	events := make([]*pb.Event, 0, 2*len(changes))
	for _, change := range changes {
		if change.Before != nil {
			events = append(events, change.Before)
		}
		events = append(events, change.After)
	}
	return h.nameCalendarInstructors(ctx, events)
}

func (h *Handler) ChangeOptionsFetch(ctx context.Context, req *connect.Request[rpc.ChangeOptionsFetchRequest]) (*connect.Response[rpc.ChangeOptionsFetchResponse], error) {
	if req.Msg.EventId != "" {
		result, err := h.service.EventChangeOptions(ctx, req.Msg, actorFromContext(ctx), h.instructors)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(result), nil
	}
	result, err := h.service.ChangeOptions(ctx, req.Msg, actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	if len(result.Events) > 0 && !req.Msg.EventsOnly {
		result.Instructors, err = h.instructors(ctx, nil)
		if err != nil {
			return nil, err
		}
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) rpcError(ctx context.Context, err error) error {
	var connectErr *connect.Error
	if errors.As(err, &connectErr) {
		return connectErr
	}
	if errors.Is(err, context.Canceled) {
		return connect.NewError(connect.CodeCanceled, err)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return connect.NewError(connect.CodeDeadlineExceeded, err)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23P01" && pgErr.ConstraintName == "terms_daterange_excl" {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("даты пересекаются с другим учебным периодом"))
	}
	if errors.Is(err, gorm.ErrDuplicatedKey) || errors.Is(err, gorm.ErrForeignKeyViolated) || errors.Is(err, gorm.ErrCheckConstraintViolated) {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("запись нарушает ограничения справочника"))
	}
	h.log.ErrorContext(ctx, "schedule storage request failed", "error_type", fmt.Sprintf("%T", err))
	return connect.NewError(connect.CodeInternal, errors.New("не удалось выполнить операцию с расписанием"))
}

func (h *Handler) instructors(ctx context.Context, ids []string) ([]*pb.Instructor, error) {
	return h.departmentInstructors(ctx, ids, 0)
}

func (h *Handler) departmentInstructors(ctx context.Context, ids []string, department int32) ([]*pb.Instructor, error) {
	const pageSize = 200
	batches := slices.Collect(slices.Chunk(ids, pageSize))
	if len(batches) == 0 {
		batches = [][]string{nil}
	}
	seen := make(map[string]bool)
	var instructors []*pb.Instructor
	for _, batch := range batches {
		for offset := int32(0); ; {
			resp, err := h.directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
				Role: mdmenum.UserRole_USER_ROLE_TEACHER, UserStatus: mdmenum.UserStatus_USER_STATUS_ACTIVE,
				EmployeeDepartment: mdmenum.UserEmployeeDepartment(department), ProfileKind: "employee", UserUuids: batch, Limit: pageSize, Offset: offset,
			}))
			if err != nil {
				return nil, directoryUnavailable()
			}
			for _, user := range resp.Msg.GetUsers() {
				id := user.GetUuid()
				if department != 0 && !slices.ContainsFunc(user.Employees, func(e *mdm.UserDirectoryEmployee) bool { return int32(e.GetDepartment()) == department }) {
					continue
				}
				if id != "" && !seen[id] {
					seen[id] = true
					instructors = append(instructors, &pb.Instructor{Id: id, Name: user.GetFullName()})
				}
			}
			if resp.Msg.GetNextOffset() <= offset {
				break
			}
			offset = resp.Msg.GetNextOffset()
		}
	}
	slices.SortFunc(instructors, func(a, b *pb.Instructor) int {
		return cmp.Or(strings.Compare(a.Name, b.Name), strings.Compare(a.Id, b.Id))
	})
	return instructors, nil
}

func (h *Handler) checkInstructor(ctx context.Context, id string, checked map[string]bool) error {
	if id == "" || checked[id] {
		return nil
	}
	if _, err := h.instructorDepartments(ctx, id, true); err != nil {
		return err
	}
	if checked != nil {
		checked[id] = true
	}
	return nil
}

func (h *Handler) instructorDepartments(ctx context.Context, id string, active bool) ([]int32, error) {
	if id == "" {
		return nil, nil
	}
	resp, err := h.users.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
	if err != nil && connect.CodeOf(err) != connect.CodeNotFound {
		return nil, directoryUnavailable()
	}
	if !active && err != nil {
		return nil, nil
	}
	if err != nil || active && (resp.Msg.GetUser().GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE ||
		!slices.Contains(resp.Msg.GetUser().GetRoles(), mdmenum.UserRole_USER_ROLE_TEACHER)) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("выберите действующего преподавателя из справочника"))
	}
	var departments []int32
	for _, department := range resp.Msg.GetDepartments() {
		if service.IsDepartment(int32(department)) {
			departments = append(departments, int32(department))
		}
	}
	return departments, nil
}

func (h *Handler) WorkloadFetch(ctx context.Context, req *connect.Request[rpc.WorkloadFetchRequest]) (*connect.Response[rpc.WorkloadFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	items, err := h.service.Workload(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.WorkloadFetchResponse{Items: items}), nil
}

func (h *Handler) WorkloadSave(ctx context.Context, req *connect.Request[rpc.WorkloadSaveRequest]) (*connect.Response[rpc.WorkloadSaveResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	if inputs := req.Msg.Items; len(inputs) > 0 {
		if req.Msg.Item != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("передайте одну позицию или список позиций"))
		}
		types := make(map[scheduleenum.EventType]bool)
		ids := make(map[string]bool)
		checked := make(map[string]bool)
		term := inputs[0].GetTermId()
		for _, in := range inputs {
			if in.GetTermId() != term || types[in.GetType()] {
				return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("выберите один семестр и разные виды занятий"))
			}
			if err := h.checkInstructor(ctx, in.GetInstructorId(), checked); err != nil {
				return nil, err
			}
			types[in.GetType()] = true
			if id := in.GetId(); id != "" {
				if ids[id] {
					return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("позиция нагрузки указана несколько раз"))
				}
				ids[id] = true
			}
		}
		items, err := h.service.SaveWorkloads(ctx, inputs)
		if err != nil {
			return nil, h.rpcError(ctx, err)
		}
		return connect.NewResponse(&rpc.WorkloadSaveResponse{Items: items}), nil
	}
	if err := h.checkInstructor(ctx, req.Msg.Item.GetInstructorId(), nil); err != nil {
		return nil, err
	}
	item, err := h.service.SaveWorkload(ctx, req.Msg.Item)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.WorkloadSaveResponse{Item: item}), nil
}

func (h *Handler) WorkloadDelete(ctx context.Context, req *connect.Request[rpc.WorkloadDeleteRequest]) (*connect.Response[rpc.WorkloadDeleteResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit); err != nil {
		return nil, err
	}
	if err := h.service.DeleteWorkload(ctx, req.Msg, actor); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.WorkloadDeleteResponse{}), nil
}

func (h *Handler) WorkloadGridFetch(ctx context.Context, req *connect.Request[rpc.WorkloadGridFetchRequest]) (*connect.Response[rpc.WorkloadGridFetchResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	grid, err := h.service.WorkloadGrid(ctx, req.Msg)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(grid), nil
}

func (h *Handler) WorkloadPlace(ctx context.Context, req *connect.Request[rpc.WorkloadPlaceRequest]) (*connect.Response[rpc.WorkloadPlaceResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit); err != nil {
		return nil, err
	}
	ids, err := h.service.PlaceWorkload(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.WorkloadPlaceResponse{EventId: ids[0], EventIds: ids}), nil
}

func (h *Handler) WorkloadUnplace(ctx context.Context, req *connect.Request[rpc.WorkloadUnplaceRequest]) (*connect.Response[rpc.WorkloadUnplaceResponse], error) {
	if err := require(actorFromContext(ctx).CanEdit); err != nil {
		return nil, err
	}
	if err := h.service.UnplaceWorkload(ctx, req.Msg); err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.WorkloadUnplaceResponse{}), nil
}

func (h *Handler) GroupWeekUnplace(ctx context.Context, req *connect.Request[rpc.GroupWeekUnplaceRequest]) (*connect.Response[rpc.GroupWeekUnplaceResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit); err != nil {
		return nil, err
	}
	result, err := h.service.UnplaceGroupWeek(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) EventMove(ctx context.Context, req *connect.Request[rpc.EventMoveRequest]) (*connect.Response[rpc.EventMoveResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanPublish); err != nil {
		return nil, err
	}
	result, err := h.service.MoveEvent(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) EventCancel(ctx context.Context, req *connect.Request[rpc.EventCancelRequest]) (*connect.Response[rpc.EventCancelResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanPublish || len(actor.AssignmentDepartments) > 0); err != nil {
		return nil, err
	}
	result, err := h.service.CancelEvent(ctx, req.Msg, actor)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) EventRemote(ctx context.Context, req *connect.Request[rpc.EventRemoteRequest]) (*connect.Response[rpc.EventRemoteResponse], error) {
	result, err := h.service.RemoteEvents(ctx, req.Msg, actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) EventWorkloadFetch(ctx context.Context, req *connect.Request[rpc.EventWorkloadFetchRequest]) (*connect.Response[rpc.EventWorkloadFetchResponse], error) {
	actor := actorFromContext(ctx)
	if err := require(actor.CanEdit || actor.CanPublish); err != nil {
		return nil, err
	}
	workload, err := h.service.EventWorkload(ctx, req.Msg.EventId)
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(&rpc.EventWorkloadFetchResponse{Workload: workload}), nil
}

func (h *Handler) UnassignedVisibilityFetch(ctx context.Context, req *connect.Request[rpc.UnassignedVisibilityFetchRequest]) (*connect.Response[rpc.UnassignedVisibilityFetchResponse], error) {
	result, err := h.service.UnassignedVisibility(ctx, req.Msg, actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}

func (h *Handler) UnassignedVisibilityUpdate(ctx context.Context, req *connect.Request[rpc.UnassignedVisibilityUpdateRequest]) (*connect.Response[rpc.UnassignedVisibilityUpdateResponse], error) {
	result, err := h.service.UpdateUnassignedVisibility(ctx, req.Msg, actorFromContext(ctx))
	if err != nil {
		return nil, h.rpcError(ctx, err)
	}
	return connect.NewResponse(result), nil
}
