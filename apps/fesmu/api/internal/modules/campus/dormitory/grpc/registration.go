package grpc

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"dvgmu/api/internal/modules/campus/dormitory/domain/models"
	"dvgmu/api/internal/modules/campus/dormitory/service"
	"dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	"fesmu/contract/fesmu/campus/dormitory/entity"
	servicepb "fesmu/contract/fesmu/campus/dormitory/service"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
)

type PermissionChecker interface {
	MDMCheckPermission(context.Context, int64, mdmenum.UserPermission) error
}

type MDMStudentDirectory interface {
	MDMStudentsByUserID(context.Context, int64) ([]*mdmentity.Student, error)
	MDMStudentsByRecordBook(context.Context, string) ([]*mdmentity.Student, error)
	MDMUsersFullSearch(context.Context, string) ([]*mdmentity.UserFull, error)
	MDMUsersByIDs(context.Context, []int64) ([]*mdmentity.User, error)
}

type RegistrationController struct {
	service     *service.RegistrationService
	students    MDMStudentDirectory
	permissions PermissionChecker
}

func NewRegistrationController(registrationService *service.RegistrationService, students MDMStudentDirectory, permissions PermissionChecker) *RegistrationController {
	return &RegistrationController{service: registrationService, students: students, permissions: permissions}
}

func (c *RegistrationController) RegistrationCreate(ctx context.Context, req *connect.Request[servicepb.RegistrationCreateRequest]) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	userID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if !req.Msg.GetDutyDate().IsValid() {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	if err := c.requirePermission(ctx, userID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_REGISTER); err != nil {
		return nil, err
	}
	students, err := c.students.MDMStudentsByUserID(ctx, userID)
	if err != nil {
		return nil, registrationError(err)
	}
	if len(students) == 0 {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	registration, err := c.service.Create(ctx, userID, req.Msg.GetDutyDate().AsTime(), time.Now())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись создана"}), nil
}

func (c *RegistrationController) RegistrationFetch(ctx context.Context, req *connect.Request[servicepb.RegistrationFetchRequest]) (*connect.Response[servicepb.RegistrationFetchResponse], error) {
	userID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.GetIncludeAll() {
		if req.Msg.RecordBook != nil || req.Msg.UserId != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
		}
		if err := c.requirePermission(ctx, userID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_VIEW); err != nil {
			return nil, err
		}
	}
	if req.Msg.RecordBook != nil {
		if err := c.requireManage(ctx, userID); err != nil {
			return nil, err
		}
	}
	if req.Msg.StartDate != nil && !req.Msg.StartDate.IsValid() || req.Msg.EndDate != nil && !req.Msg.EndDate.IsValid() {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	start, end := timestampValue(req.Msg.GetStartDate()), timestampValue(req.Msg.GetEndDate())
	var registrations []models.Registration
	if req.Msg.RecordBook != nil {
		students, lookupErr := c.students.MDMStudentsByRecordBook(ctx, req.Msg.GetRecordBook())
		if lookupErr != nil {
			return nil, registrationError(lookupErr)
		}
		userIDs := make([]int64, 0, len(students))
		for _, student := range students {
			userIDs = append(userIDs, student.GetUserId())
		}
		registrations, err = c.service.FetchByUserIDs(ctx, userIDs, start, end)
	} else if req.Msg.GetIncludeAll() {
		registrations, err = c.service.Fetch(ctx, nil, start, end)
	} else {
		targetID := userID
		if req.Msg.UserId != nil {
			targetID = req.Msg.GetUserId()
		}
		if targetID != userID {
			if err := c.requireManage(ctx, userID); err != nil {
				return nil, err
			}
		}
		registrations, err = c.service.Fetch(ctx, &targetID, start, end)
	}
	if err != nil {
		return nil, registrationError(err)
	}
	result, err := c.registrationViews(ctx, registrations)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&servicepb.RegistrationFetchResponse{Registrations: result}), nil
}

func (c *RegistrationController) RegistrationCalendar(ctx context.Context, req *connect.Request[servicepb.RegistrationCalendarRequest]) (*connect.Response[servicepb.RegistrationCalendarResponse], error) {
	if _, err := identity.ID(ctx); err != nil {
		return nil, err
	}
	startDate, endDate := service.NextDutyMonthRange(time.Now())
	start, end := &startDate, &endDate
	registrations, err := c.service.Fetch(ctx, nil, start, end)
	if err != nil {
		return nil, registrationError(err)
	}
	slots := make([]*servicepb.CalendarSlot, 0, len(registrations))
	for _, registration := range registrations {
		slots = append(slots, &servicepb.CalendarSlot{
			Floor: registration.Floor, Room: registration.Room,
			Building: mdmenum.UserDormitoryBuilding(registration.Building),
			DutyDate: calendarTimestamp(registration.DutyDate),
		})
	}
	return connect.NewResponse(&servicepb.RegistrationCalendarResponse{Slots: slots}), nil
}

func (c *RegistrationController) RegistrationByID(ctx context.Context, req *connect.Request[servicepb.RegistrationByIDRequest]) (*connect.Response[servicepb.RegistrationByIDResponse], error) {
	userID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	registration, err := c.service.ByID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, registrationError(err)
	}
	if registration.UserID != userID {
		if err := c.requireManage(ctx, userID); err != nil {
			return nil, err
		}
	}
	views, err := c.registrationViews(ctx, []models.Registration{*registration})
	if err != nil {
		return nil, err
	}
	var view *servicepb.RegistrationView
	if len(views) > 0 {
		view = views[0]
	}
	return connect.NewResponse(&servicepb.RegistrationByIDResponse{Registration: view}), nil
}

func (c *RegistrationController) RegistrationAdminCreate(ctx context.Context, req *connect.Request[servicepb.RegistrationAdminCreateRequest]) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	actorID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.requireManage(ctx, actorID); err != nil {
		return nil, err
	}
	if !req.Msg.GetDutyDate().IsValid() {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	students, err := c.students.MDMStudentsByUserID(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, registrationError(err)
	}
	if len(students) == 0 {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	registration, err := c.service.AdminCreate(ctx, req.Msg.GetUserId(), req.Msg.GetDutyDate().AsTime())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись сохранена администратором"}), nil
}

func (c *RegistrationController) RegistrationEdit(ctx context.Context, req *connect.Request[servicepb.RegistrationEditRequest]) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	actorID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.requirePermission(ctx, actorID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_EDIT); err != nil {
		return nil, err
	}
	if !req.Msg.GetDutyDate().IsValid() {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	registration, err := c.service.Edit(ctx, req.Msg.GetId(), req.Msg.GetDutyDate().AsTime())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись обновлена"}), nil
}

func (c *RegistrationController) UserSearch(ctx context.Context, req *connect.Request[servicepb.UserSearchRequest]) (*connect.Response[servicepb.UserSearchResponse], error) {
	actorID, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.requireManage(ctx, actorID); err != nil {
		return nil, err
	}
	query := strings.TrimSpace(req.Msg.GetQuery())
	if len([]rune(query)) < 2 {
		return connect.NewResponse(&servicepb.UserSearchResponse{}), nil
	}
	users, err := c.students.MDMUsersFullSearch(ctx, query)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err)
	}
	return connect.NewResponse(&servicepb.UserSearchResponse{Users: users}), nil
}

func (c *RegistrationController) registrationViews(ctx context.Context, registrations []models.Registration) ([]*servicepb.RegistrationView, error) {
	users, err := c.students.MDMUsersByIDs(ctx, registrationUserIDs(registrations))
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err)
	}
	usersByID := make(map[int64]*mdmentity.User, len(users))
	for _, user := range users {
		usersByID[user.GetId()] = user
	}
	result := make([]*servicepb.RegistrationView, 0, len(registrations))
	for i := range registrations {
		duty := &registrations[i]
		profile := &mdmentity.Dormitory{UserId: duty.UserID, Building: mdmenum.UserDormitoryBuilding(duty.Building)}
		if duty.Room > 0 {
			profile.Room = strconv.Itoa(int(duty.Room))
		}
		user := usersByID[duty.UserID]
		view := &servicepb.RegistrationView{Registration: toProto(duty), Dormitory: profile, Floor: duty.Floor}
		if user != nil {
			view.UserUuid = user.GetUuid()
			view.UserEmail = user.GetEmail()
			patronymic := ""
			if user.Patronymic != nil {
				patronymic = *user.Patronymic
			}
			view.UserDisplayName = strings.TrimSpace(strings.Join([]string{user.GetLastName(), user.GetFirstName(), patronymic}, " "))
		}
		result = append(result, view)
	}
	return result, nil
}

func registrationUserIDs(registrations []models.Registration) []int64 {
	var ids []int64
	seen := make(map[int64]bool)
	for _, registration := range registrations {
		if !seen[registration.UserID] {
			seen[registration.UserID] = true
			ids = append(ids, registration.UserID)
		}
	}
	return ids
}

func (c *RegistrationController) requireManage(ctx context.Context, userID int64) error {
	return c.requirePermission(ctx, userID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_MANAGE)
}

func (c *RegistrationController) requirePermission(ctx context.Context, userID int64, permission mdmenum.UserPermission) error {
	if err := c.permissions.MDMCheckPermission(ctx, userID, permission); err != nil {
		if errors.Is(err, utils.ErrPermissionDenied) {
			return connect.NewError(connect.CodePermissionDenied, err)
		}
		return connect.NewError(connect.CodeUnavailable, err)
	}
	return nil
}

func registrationError(err error) error {
	switch {
	case errors.Is(err, utils.ErrRegistrationNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrDutySlotTaken), errors.Is(err, utils.ErrDutyMonthTaken):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, utils.ErrInvalidRegistration):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrStudentNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrNotNextMonth), errors.Is(err, utils.ErrDutyDisabled), errors.Is(err, utils.ErrDutyRoomUnknown):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, utils.ErrPermissionDenied):
		return connect.NewError(connect.CodePermissionDenied, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}

func toProto(registration *models.Registration) *entity.Registration {
	return &entity.Registration{Id: registration.ID, UserId: registration.UserID, DutyDate: calendarTimestamp(registration.DutyDate), CreatedAt: timestamppb.New(registration.CreatedAt), UpdatedAt: timestamppb.New(registration.UpdatedAt)}
}

func calendarTimestamp(value time.Time) *timestamppb.Timestamp {
	return timestamppb.New(time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, time.UTC))
}

func timestampValue(value *timestamppb.Timestamp) *time.Time {
	if value == nil {
		return nil
	}
	result := value.AsTime()
	return &result
}
