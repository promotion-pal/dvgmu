package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/dormitory/internal/domain/models"
	"dvgmu/dormitory/internal/service"
	"dvgmu/dormitory/internal/storage"
	"dvgmu/dormitory/internal/utils"
	"fesmu/contract/dormitory/entity"
	servicepb "fesmu/contract/dormitory/service"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type PermissionChecker interface {
	MDMCheckPermission(context.Context, int64, mdmenum.UserPermission) error
}

type MDMStudentDirectory interface {
	MDMStudentsByUserID(context.Context, int64) ([]*mdmentity.Student, error)
	MDMStudentsByRecordBook(context.Context, string) ([]*mdmentity.Student, error)
	MDMUsersFullSearch(context.Context, string) ([]*mdmentity.UserFull, error)
	MDMUsersByIDs(context.Context, []int64) ([]*mdmentity.User, error)
	MDMDormitoriesByUserIDs(context.Context, []int64) ([]*mdmentity.Dormitory, error)
}

type AccessRequestMDM interface {
	MDMUserFullByID(context.Context, int64) (*mdmentity.UserFull, error)
	MDMEmployeeDutyPermissionGroups(context.Context) ([]*mdmentity.PermissionGroup, error)
	MDMAddEmployeeDutyGroupMember(context.Context, int64, int64, int64, int64) error
	MDMUsersByIDs(context.Context, []int64) ([]*mdmentity.User, error)
}

type RegistrationController struct {
	service        *service.RegistrationService
	students       MDMStudentDirectory
	permissions    PermissionChecker
	sharedSecret   string
	accessRequests *service.AccessRequestService
	accessMDM      AccessRequestMDM
}

func NewRegistrationController(registrationService *service.RegistrationService, students MDMStudentDirectory, permissions PermissionChecker, accessRequests *service.AccessRequestService, accessMDM AccessRequestMDM, sharedSecret string) *RegistrationController {
	return &RegistrationController{service: registrationService, students: students, permissions: permissions, accessRequests: accessRequests, accessMDM: accessMDM, sharedSecret: sharedSecret}
}

func (c *RegistrationController) RegistrationCreate(ctx context.Context, req *connect.Request[servicepb.RegistrationCreateRequest]) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.GetDutyDate() == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	studentPermissionErr := c.permissions.MDMCheckPermission(ctx, userID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_REGISTER)
	employeePermissionErr := c.permissions.MDMCheckPermission(ctx, userID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_EMPLOYEE_REGISTER)
	if studentPermissionErr != nil && !errors.Is(studentPermissionErr, utils.ErrPermissionDenied) {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось проверить права пользователя"))
	}
	if employeePermissionErr != nil && !errors.Is(employeePermissionErr, utils.ErrPermissionDenied) {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось проверить права пользователя"))
	}
	if studentPermissionErr == nil {
		students, studentErr := c.students.MDMStudentsByUserID(ctx, userID)
		if studentErr != nil && employeePermissionErr != nil {
			return nil, registrationError(studentErr)
		}
		for _, candidate := range students {
			if candidate.GetStatus() == mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
				profile, profileErr := c.residentProfile(ctx, userID)
				if profileErr != nil {
					return nil, registrationError(profileErr)
				}
				return c.createSelfRegistration(ctx, userID, profile, req.Msg.GetDutyDate().AsTime())
			}
		}
	}
	if employeePermissionErr == nil {
		profile, err := c.activeEmployeeResidentProfile(ctx, userID)
		if err != nil {
			return nil, err
		}
		return c.createSelfRegistration(ctx, userID, profile.GetDormitory(), req.Msg.GetDutyDate().AsTime())
	}
	if studentPermissionErr == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	return nil, connect.NewError(connect.CodePermissionDenied, utils.ErrPermissionDenied)
}

func (c *RegistrationController) createSelfRegistration(ctx context.Context, userID int64, profile *mdmentity.Dormitory, dutyDate time.Time) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	room, err := roomNumber(profile.GetRoom())
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	if err := c.ensureFloorAvailable(ctx, profile.GetBuilding(), room, dutyDate, 0); err != nil {
		return nil, registrationError(err)
	}
	registration, err := c.service.Create(ctx, userID, dutyDate, time.Now())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись создана"}), nil
}

func (c *RegistrationController) RegistrationFetch(ctx context.Context, req *connect.Request[servicepb.RegistrationFetchRequest]) (*connect.Response[servicepb.RegistrationFetchResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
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
	start, end := timestampValue(req.Msg.GetStartDate()), timestampValue(req.Msg.GetEndDate())
	var registrations []models.Registration
	if req.Msg.RecordBook != nil {
		students, err := c.students.MDMStudentsByRecordBook(ctx, req.Msg.GetRecordBook())
		if err != nil {
			return nil, registrationError(err)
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
	if _, err := c.authenticatedUserID(req.Header()); err != nil {
		return nil, err
	}
	startDate, endDate := service.NextDutyMonthRange(time.Now())
	start, end := &startDate, &endDate
	registrations, err := c.service.Fetch(ctx, nil, start, end)
	if err != nil {
		return nil, registrationError(err)
	}
	profiles, err := c.students.MDMDormitoriesByUserIDs(ctx, registrationUserIDs(registrations))
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err)
	}
	profilesByUser := make(map[int64]*mdmentity.Dormitory, len(profiles))
	for _, profile := range profiles {
		profilesByUser[profile.GetUserId()] = profile
	}
	slots := make([]*servicepb.CalendarSlot, 0, len(registrations))
	for _, registration := range registrations {
		profile := profilesByUser[registration.UserID]
		if profile == nil {
			continue
		}
		room, parseErr := roomNumber(profile.GetRoom())
		if parseErr != nil {
			continue
		}
		slots = append(slots, &servicepb.CalendarSlot{Floor: room / 100, Room: room, Building: profile.GetBuilding(), DutyDate: calendarTimestamp(registration.DutyDate)})
	}
	return connect.NewResponse(&servicepb.RegistrationCalendarResponse{Slots: slots}), nil
}

func (c *RegistrationController) RegistrationByID(ctx context.Context, req *connect.Request[servicepb.RegistrationByIDRequest]) (*connect.Response[servicepb.RegistrationByIDResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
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
	actorID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.requireManage(ctx, actorID); err != nil {
		return nil, err
	}
	if req.Msg.GetDutyDate() == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	students, err := c.students.MDMStudentsByUserID(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, registrationError(err)
	}
	activeStudent := false
	for _, student := range students {
		if student.GetStatus() == mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
			activeStudent = true
			break
		}
	}
	if !activeStudent {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	profile, err := c.residentProfile(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, registrationError(err)
	}
	room, err := roomNumber(profile.GetRoom())
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	if err := c.ensureFloorAvailable(ctx, profile.GetBuilding(), room, req.Msg.GetDutyDate().AsTime(), 0); err != nil {
		return nil, registrationError(err)
	}
	registration, err := c.service.AdminCreate(ctx, req.Msg.GetUserId(), req.Msg.GetDutyDate().AsTime())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись сохранена администратором"}), nil
}

func (c *RegistrationController) RegistrationEdit(ctx context.Context, req *connect.Request[servicepb.RegistrationEditRequest]) (*connect.Response[servicepb.RegistrationCreateResponse], error) {
	actorID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.requirePermission(ctx, actorID, mdmenum.UserPermission_USER_PERMISSION_DORMITORY_EDIT); err != nil {
		return nil, err
	}
	if req.Msg.GetDutyDate() == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, utils.ErrInvalidRegistration)
	}
	registration, err := c.service.ByID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, registrationError(err)
	}
	profile, err := c.residentProfile(ctx, registration.UserID)
	if err != nil {
		return nil, registrationError(err)
	}
	room, err := roomNumber(profile.GetRoom())
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, utils.ErrStudentNotFound)
	}
	if err := c.ensureFloorAvailable(ctx, profile.GetBuilding(), room, req.Msg.GetDutyDate().AsTime(), registration.ID); err != nil {
		return nil, registrationError(err)
	}
	registration, err = c.service.Edit(ctx, req.Msg.GetId(), req.Msg.GetDutyDate().AsTime())
	if err != nil {
		return nil, registrationError(err)
	}
	return connect.NewResponse(&servicepb.RegistrationCreateResponse{Id: registration.ID, Success: true, Message: "запись обновлена"}), nil
}

func (c *RegistrationController) UserSearch(ctx context.Context, req *connect.Request[servicepb.UserSearchRequest]) (*connect.Response[servicepb.UserSearchResponse], error) {
	actorID, err := c.authenticatedUserID(req.Header())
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

func (c *RegistrationController) AccessRequestableGroupsFetch(ctx context.Context, req *connect.Request[servicepb.AccessRequestableGroupsFetchRequest]) (*connect.Response[servicepb.AccessRequestableGroupsFetchResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	groups, err := c.requestableEmployeeDutyGroups(ctx, userID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&servicepb.AccessRequestableGroupsFetchResponse{Groups: groups}), nil
}

func (c *RegistrationController) AccessRequestCreate(ctx context.Context, req *connect.Request[servicepb.AccessRequestCreateRequest]) (*connect.Response[servicepb.AccessRequestCreateResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	groups, err := c.requestableEmployeeDutyGroups(ctx, userID)
	if err != nil {
		return nil, err
	}
	var selected *mdmentity.PermissionGroup
	for _, group := range groups {
		if group.GetId() == req.Msg.GetGroupId() {
			selected = group
			break
		}
	}
	if selected == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("можно запросить только разрешённую группу для записи сотрудников на дежурство"))
	}
	request, err := c.accessRequests.Create(ctx, userID, selected.GetId(), selected.GetName(), req.Msg.GetReason())
	if errors.Is(err, storage.ErrAccessRequestExists) {
		return nil, connect.NewError(connect.CodeAlreadyExists, err)
	}
	if errors.Is(err, service.ErrInvalidAccessRequest) {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	message, err := c.accessRequestMessages(ctx, []models.AccessRequest{*request}, nil)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&servicepb.AccessRequestCreateResponse{Request: message[0]}), nil
}

func (c *RegistrationController) AccessRequestsFetch(ctx context.Context, req *connect.Request[servicepb.AccessRequestsFetchRequest]) (*connect.Response[servicepb.AccessRequestsFetchResponse], error) {
	userID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	var filter *int64
	if req.Msg.GetIncludeAll() {
		if err := c.requireManage(ctx, userID); err != nil {
			return nil, err
		}
	} else {
		filter = &userID
	}
	requests, events, err := c.accessRequests.Fetch(ctx, filter)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	messages, err := c.accessRequestMessages(ctx, requests, events)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&servicepb.AccessRequestsFetchResponse{Requests: messages}), nil
}

func (c *RegistrationController) AccessRequestReview(ctx context.Context, req *connect.Request[servicepb.AccessRequestReviewRequest]) (*connect.Response[servicepb.AccessRequestReviewResponse], error) {
	actorID, err := c.authenticatedUserID(req.Header())
	if err != nil {
		return nil, err
	}
	if err := c.requireManage(ctx, actorID); err != nil {
		return nil, err
	}
	comment := strings.TrimSpace(req.Msg.GetComment())
	if !req.Msg.GetApprove() && comment == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("укажите причину отказа"))
	}
	request, err := c.accessRequests.BeginReview(ctx, req.Msg.GetId(), actorID, req.Msg.GetApprove(), comment)
	if errors.Is(err, storage.ErrAccessRequestSelfReview) {
		return nil, connect.NewError(connect.CodePermissionDenied, err)
	}
	if errors.Is(err, utils.ErrRegistrationNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("заявка на доступ не найдена"))
	}
	if errors.Is(err, storage.ErrAccessRequestConflict) || errors.Is(err, service.ErrInvalidAccessRequest) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if req.Msg.GetApprove() {
		if _, checkErr := c.activeEmployeeProfile(ctx, request.UserID); checkErr != nil {
			request, err = c.accessRequests.FinishReview(ctx, request.ID, actorID, false, "Не удалось подтвердить активную учётную запись сотрудника.")
		} else {
			err = c.accessMDM.MDMAddEmployeeDutyGroupMember(ctx, request.UserID, request.GroupID, actorID, request.ID)
			if err != nil {
				request, err = c.accessRequests.FinishReview(ctx, request.ID, actorID, false, "MDM не подтвердил добавление в группу. Можно повторить решение.")
			} else {
				request, err = c.accessRequests.FinishReview(ctx, request.ID, actorID, true, comment)
			}
		}
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	}
	requests, events, err := c.accessRequests.Fetch(ctx, nil)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	messages, err := c.accessRequestMessages(ctx, requests, events)
	if err != nil {
		return nil, err
	}
	for _, message := range messages {
		if message.Id == req.Msg.GetId() {
			return connect.NewResponse(&servicepb.AccessRequestReviewResponse{Request: message}), nil
		}
	}
	return nil, connect.NewError(connect.CodeNotFound, errors.New("заявка не найдена"))
}

func (c *RegistrationController) activeEmployeeProfile(ctx context.Context, userID int64) (*mdmentity.UserFull, error) {
	profile, err := c.accessMDM.MDMUserFullByID(ctx, userID)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось проверить профиль MDM"))
	}
	if profile == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("профиль MDM не найден"))
	}
	user := profile.GetUser()
	if user == nil || user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("запрос доступен только активному сотруднику"))
	}
	isEmployee := false
	for _, role := range user.GetRoles() {
		if role == mdmenum.UserRole_USER_ROLE_EMPLOYEE {
			isEmployee = true
			break
		}
	}
	if !isEmployee && profile.GetEmployee() == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("запрос доступен только сотруднику с ролью сотрудника в MDM"))
	}
	return profile, nil
}

func (c *RegistrationController) activeEmployeeResidentProfile(ctx context.Context, userID int64) (*mdmentity.UserFull, error) {
	profile, err := c.activeEmployeeProfile(ctx, userID)
	if err != nil {
		return nil, err
	}
	residence := profile.GetDormitory()
	if residence == nil || residence.GetBuilding() == mdmenum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_UNSPECIFIED {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("для записи на дежурство укажите общежитие, корпус и комнату в MDM"))
	}
	if _, err := roomNumber(residence.GetRoom()); err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("для записи на дежурство укажите общежитие, корпус и комнату в MDM"))
	}
	return profile, nil
}

func (c *RegistrationController) requestableEmployeeDutyGroups(ctx context.Context, userID int64) ([]*mdmentity.PermissionGroup, error) {
	profile, err := c.activeEmployeeProfile(ctx, userID)
	if err != nil {
		return nil, err
	}
	if profile == nil || profile.GetUser() == nil || profile.GetUser().GetPermission() == nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось загрузить группы профиля MDM"))
	}
	assigned := make(map[int64]struct{}, len(profile.GetUser().GetPermission().GetGroups()))
	for _, group := range profile.GetUser().GetPermission().GetGroups() {
		assigned[group.GetId()] = struct{}{}
	}
	groups, err := c.accessMDM.MDMEmployeeDutyPermissionGroups(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось загрузить доступные группы MDM"))
	}
	result := make([]*mdmentity.PermissionGroup, 0, len(groups))
	for _, group := range groups {
		if _, ok := assigned[group.GetId()]; !ok {
			result = append(result, group)
		}
	}
	return result, nil
}

func (c *RegistrationController) accessRequestMessages(ctx context.Context, requests []models.AccessRequest, events []models.AccessRequestEvent) ([]*servicepb.AccessRequest, error) {
	if len(requests) == 0 {
		return []*servicepb.AccessRequest{}, nil
	}
	ids := make(map[int64]struct{})
	for _, request := range requests {
		ids[request.UserID] = struct{}{}
		if request.ReviewerUserID != nil {
			ids[*request.ReviewerUserID] = struct{}{}
		}
	}
	for _, event := range events {
		ids[event.ActorUserID] = struct{}{}
	}
	userIDs := make([]int64, 0, len(ids))
	for id := range ids {
		userIDs = append(userIDs, id)
	}
	users, _ := c.accessMDM.MDMUsersByIDs(ctx, userIDs)
	names := make(map[int64]*mdmentity.User, len(users))
	for _, user := range users {
		names[user.GetId()] = user
	}
	groupPermissions := make(map[int64][]mdmenum.UserPermission)
	groups, groupErr := c.accessMDM.MDMEmployeeDutyPermissionGroups(ctx)
	if groupErr == nil {
		for _, group := range groups {
			for _, permission := range group.GetPermissions() {
				groupPermissions[group.GetId()] = append(groupPermissions[group.GetId()], permission)
			}
		}
	}
	eventsByRequest := make(map[int64][]*servicepb.AccessRequestEvent)
	for _, event := range events {
		eventsByRequest[event.RequestID] = append(eventsByRequest[event.RequestID], &servicepb.AccessRequestEvent{
			Id: event.ID, ActorUserId: event.ActorUserID, ActorName: displayName(names[event.ActorUserID]),
			Action: event.Action, Comment: event.Comment, CreatedAt: timestamppb.New(event.CreatedAt),
		})
	}
	result := make([]*servicepb.AccessRequest, 0, len(requests))
	for _, request := range requests {
		user := names[request.UserID]
		var reviewedAt *timestamppb.Timestamp
		if request.ReviewedAt != nil {
			reviewedAt = timestamppb.New(*request.ReviewedAt)
		}
		var reviewerID int64
		if request.ReviewerUserID != nil {
			reviewerID = *request.ReviewerUserID
		}
		result = append(result, &servicepb.AccessRequest{
			Id: request.ID, UserId: request.UserID, GroupId: request.GroupID, GroupName: request.GroupName,
			Reason: request.Reason, Status: request.Status, DecisionComment: request.DecisionComment,
			ReviewerUserId: reviewerID, RequestedAt: timestamppb.New(request.RequestedAt), ReviewedAt: reviewedAt,
			RequesterName: displayName(user), RequesterEmail: user.GetEmail(), Events: eventsByRequest[request.ID],
			GroupPermissions: groupPermissions[request.GroupID],
		})
	}
	return result, nil
}

func displayName(user *mdmentity.User) string {
	if user == nil {
		return "Пользователь не найден в MDM"
	}
	patronymic := ""
	if user.Patronymic != nil {
		patronymic = *user.Patronymic
	}
	return strings.TrimSpace(strings.Join([]string{user.GetLastName(), user.GetFirstName(), patronymic}, " "))
}

func dormitoryBuildingName(building mdmenum.UserDormitoryBuilding) string {
	switch building {
	case mdmenum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_2:
		return "2 общежитие"
	case mdmenum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_3:
		return "3 общежитие"
	case mdmenum.UserDormitoryBuilding_USER_DORMITORY_BUILDING_4:
		return "4 общежитие"
	default:
		return ""
	}
}

func (c *RegistrationController) residentProfile(ctx context.Context, userID int64) (*mdmentity.Dormitory, error) {
	profiles, err := c.students.MDMDormitoriesByUserIDs(ctx, []int64{userID})
	if err != nil {
		return nil, err
	}
	if len(profiles) == 0 {
		return nil, utils.ErrStudentNotFound
	}
	return profiles[0], nil
}

func (c *RegistrationController) registrationViews(ctx context.Context, registrations []models.Registration) ([]*servicepb.RegistrationView, error) {
	profiles, err := c.students.MDMDormitoriesByUserIDs(ctx, registrationUserIDs(registrations))
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err)
	}
	users, err := c.students.MDMUsersByIDs(ctx, registrationUserIDs(registrations))
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, err)
	}
	profilesByUser := make(map[int64]*mdmentity.Dormitory, len(profiles))
	for _, profile := range profiles {
		profilesByUser[profile.GetUserId()] = profile
	}
	usersByID := make(map[int64]*mdmentity.User, len(users))
	for _, user := range users {
		usersByID[user.GetId()] = user
	}
	result := make([]*servicepb.RegistrationView, 0, len(registrations))
	for i := range registrations {
		profile := profilesByUser[registrations[i].UserID]
		user := usersByID[registrations[i].UserID]
		view := &servicepb.RegistrationView{Registration: toProto(&registrations[i]), Dormitory: profile}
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
	ids := make([]int64, 0, len(registrations))
	for _, registration := range registrations {
		ids = append(ids, registration.UserID)
	}
	return ids
}

func roomNumber(value string) (int32, error) {
	room, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || room < 100 || room > 5099 || room/100 < 1 || room/100 > 50 {
		return 0, utils.ErrInvalidRegistration
	}
	return int32(room), nil
}

func (c *RegistrationController) ensureFloorAvailable(ctx context.Context, building mdmenum.UserDormitoryBuilding, room int32, dutyDate time.Time, exceptID int64) error {
	date := serviceDate(dutyDate)
	registrations, err := c.service.Fetch(ctx, nil, &date, &date)
	if err != nil {
		return err
	}
	profiles, err := c.students.MDMDormitoriesByUserIDs(ctx, registrationUserIDs(registrations))
	if err != nil {
		return err
	}
	type residence struct {
		building mdmenum.UserDormitoryBuilding
		room     int32
	}
	residences := make(map[int64]residence, len(profiles))
	for _, profile := range profiles {
		if currentRoom, parseErr := roomNumber(profile.GetRoom()); parseErr == nil {
			residences[profile.GetUserId()] = residence{building: profile.GetBuilding(), room: currentRoom}
		}
	}
	for _, registration := range registrations {
		if registration.ID == exceptID {
			continue
		}
		if current, exists := residences[registration.UserID]; exists && current.building == building && current.room/100 == room/100 {
			return utils.ErrDutySlotTaken
		}
	}
	return nil
}

func serviceDate(value time.Time) time.Time {
	value = value.UTC()
	return time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, time.UTC)
}

func (c *RegistrationController) authenticatedUserID(header http.Header) (int64, error) {
	if c.sharedSecret == "" || subtle.ConstantTimeCompare([]byte(header.Get("X-Gateway-Secret")), []byte(c.sharedSecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrGatewayIdentityRequired)
	}
	userID, err := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || userID <= 0 {
		return 0, connect.NewError(connect.CodeUnauthenticated, utils.ErrUserIDRequired)
	}
	return userID, nil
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
	case errors.Is(err, utils.ErrDutySlotTaken):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, utils.ErrInvalidRegistration):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrStudentNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrNotNextMonth):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	case errors.Is(err, utils.ErrPermissionDenied):
		return connect.NewError(connect.CodePermissionDenied, err)
	case errors.Is(err, utils.ErrNotNextMonth):
		return connect.NewError(connect.CodeFailedPrecondition, err)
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

func timestampValue(value interface{ AsTime() time.Time }) *time.Time {
	if value == nil {
		return nil
	}
	result := value.AsTime()
	return &result
}

func optionalValue[T any](value *T) *T { return value }
