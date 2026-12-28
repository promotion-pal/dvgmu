package grpc

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"slices"
	"strconv"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/service"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	rpc "fesmu/contract/schedula/service"
	schedulaconnect "fesmu/contract/schedula/service/serviceconnect"
)

type actorKey struct{}

func Authenticate(token, gatewaySecret string, users mdmconnect.UserServiceClient) connect.UnaryInterceptorFunc {
	expectedToken := sha256.Sum256([]byte("Bearer " + token))
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			actualToken := sha256.Sum256([]byte(req.Header().Get("Authorization")))
			if token == "" || subtle.ConstantTimeCompare(actualToken[:], expectedToken[:]) != 1 {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется служебный доступ"))
			}
			switch req.Spec().Procedure {
			case schedulaconnect.SchedulaServicePublicScheduleFetchProcedure,
				schedulaconnect.SchedulaServiceTermFetchProcedure,
				schedulaconnect.SchedulaServiceHolidayFetchProcedure:
				return next(ctx, req)
			}
			if gatewaySecret == "" || subtle.ConstantTimeCompare([]byte(req.Header().Get("X-Gateway-Secret")), []byte(gatewaySecret)) != 1 {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется подтверждённая сессия портала"))
			}
			id := strings.TrimSpace(req.Header().Get("X-Authenticated-User-UUID"))
			userID, err := strconv.ParseInt(req.Header().Get("X-Authenticated-User-ID"), 10, 64)
			if id == "" || err != nil || userID < 1 {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется вход в личный кабинет"))
			}
			schedule, _ := req.Any().(*rpc.ScheduleFetchRequest)
			actor, err := actorFromGateway(ctx, users, id, userID, req.Header(), schedule, req.Spec().Procedure)
			if err != nil {
				return nil, err
			}
			return next(context.WithValue(ctx, actorKey{}, actor), req)
		}
	}
}

func actorFromGateway(ctx context.Context, users mdmconnect.UserServiceClient, uuid string, userID int64, headers mapHeader, schedule *rpc.ScheduleFetchRequest, procedure string) (service.Actor, error) {
	response, err := users.UserFullFetchByID(ctx, connect.NewRequest(&mdm.UserFullFetchByIDRequest{Id: userID}))
	if err != nil || response.Msg.GetUserFull() == nil || response.Msg.GetUserFull().GetUser() == nil {
		return service.Actor{}, directoryUnavailable()
	}
	full := response.Msg.GetUserFull()
	user := full.GetUser()
	if user.GetUuid() != uuid || user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return service.Actor{}, connect.NewError(connect.CodePermissionDenied, errors.New("учётная запись недоступна"))
	}
	roles := user.GetRoles()
	admin := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_ADMIN)
	student := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_STUDENT)
	employee := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_EMPLOYEE)
	permissions := permissionSet(headers.Get("X-Authenticated-Permissions"))
	can := func(permission mdmenum.UserPermission) bool {
		return admin || permissions[permission.String()]
	}
	actor := service.Actor{
		ID: uuid, Student: student,
		Teacher:            false,
		Name:               strings.TrimSpace(strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")),
		CanEdit:            can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_DRAFTS),
		CanReadPlanRows:    can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_DRAFTS),
		CanPublish:         can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_PUBLICATION),
		CanReviewChanges:   can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_CHANGES),
		CanReviewTransfers: can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_TRANSFER_REVIEW),
		CanEditCatalog:     can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_CATALOG),
		CanViewReports:     can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_REPORTS),
		CanViewFeedback:    can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_FEEDBACK),
	}
	if student && (procedure == schedulaconnect.SchedulaServiceFeedbackStatusFetchProcedure ||
		procedure == schedulaconnect.SchedulaServiceFeedbackSubmitProcedure ||
		schedule != nil && !schedule.GetCapabilitiesOnly() && (schedule.GetUpcomingMoves() || schedule.GetUpcomingMakeups() || !schedule.GetByGroup())) {
		groups, err := studentGroups(ctx, users, userID)
		if err != nil {
			return service.Actor{}, err
		}
		actor.Groups = groups
	}
	if full.GetEmployee() != nil {
		departments, err := employeeDepartments(ctx, users, full.GetEmployee())
		if err != nil {
			return service.Actor{}, err
		}
		actor.Departments = departments
	}
	actor.Teacher = employee && can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_PERSONAL) && len(actor.Departments) > 0
	if can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_ASSIGNMENTS) {
		if admin {
			actor.AssignmentDepartments, err = allEmployeeDepartments(ctx, users)
			if err != nil {
				return service.Actor{}, err
			}
		} else {
			actor.AssignmentDepartments = slices.Clone(actor.Departments)
		}
	}
	actor.CanReadRoomDirectory = actor.CanEdit || actor.CanEditCatalog
	actor.CanImportRooms = actor.CanEdit || actor.CanEditCatalog
	actor.CanFindSlots = actor.CanEdit || can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_TESTING)
	if procedure == schedulaconnect.SchedulaServiceScheduleFetchProcedure && schedule != nil && schedule.GetByGroup() && !schedule.GetUpcomingMoves() && !schedule.GetUpcomingMakeups() && (student || employee || admin) {
		return actor, nil
	}
	if procedure == schedulaconnect.SchedulaServiceFeedbackFetchProcedure {
		return actor, require(actor.CanViewFeedback)
	}
	if procedure == schedulaconnect.SchedulaServiceCoursePlanOptionsFetchProcedure || procedure == schedulaconnect.SchedulaServiceCoursePlanDisciplinesFetchProcedure {
		return actor, require(actor.CanReadPlanRows)
	}
	if procedure == schedulaconnect.SchedulaServiceCatalogFetchProcedure && actor.CanReadRoomDirectory {
		return actor, nil
	}
	if procedure == schedulaconnect.SchedulaServiceRoomImportPreviewProcedure {
		return actor, require(actor.CanImportRooms)
	}
	if !student && !actor.Teacher && !actor.CanReadCatalog() && !can(mdmenum.UserPermission_USER_PERMISSION_SCHEDULE_VIEW) {
		if len(actor.AssignmentDepartments) > 0 {
			switch procedure {
			case schedulaconnect.SchedulaServiceScheduleFetchProcedure, schedulaconnect.SchedulaServiceDepartmentBoardFetchProcedure, schedulaconnect.SchedulaServiceDepartmentAssignProcedure, schedulaconnect.SchedulaServiceDepartmentMakeupProcedure,
				schedulaconnect.SchedulaServiceEventCancelProcedure,
				schedulaconnect.SchedulaServiceCyclesFetchProcedure, schedulaconnect.SchedulaServiceCycleAssignProcedure,
				schedulaconnect.SchedulaServiceChangeCreateProcedure, schedulaconnect.SchedulaServiceChangeOptionsFetchProcedure, schedulaconnect.SchedulaServiceChangeQueueFetchProcedure:
				actor.ChangeReviewOnly = true
				return actor, nil
			}
		}
		if !actor.CanReviewTransfers {
			return service.Actor{}, require(false)
		}
		switch procedure {
		case schedulaconnect.SchedulaServiceScheduleFetchProcedure,
			schedulaconnect.SchedulaServiceChangeQueueFetchProcedure,
			schedulaconnect.SchedulaServiceChangeHistoryFetchProcedure,
			schedulaconnect.SchedulaServiceChangeDecideProcedure:
			actor.ChangeReviewOnly = true
		default:
			return service.Actor{}, require(false)
		}
	}
	return actor, nil
}

type mapHeader interface{ Get(string) string }

func permissionSet(raw string) map[string]bool {
	permissions := make(map[string]bool)
	for _, value := range strings.Split(raw, ",") {
		if value = strings.TrimSpace(value); value != "" {
			permissions[value] = true
		}
	}
	return permissions
}

func employeeDepartments(ctx context.Context, users mdmconnect.UserServiceClient, employee *mdmentity.Employee) ([]int32, error) {
	organization, err := users.EmployeeOrganizationFetch(ctx, connect.NewRequest(&mdm.EmployeeOrganizationFetchRequest{}))
	if err != nil {
		return nil, directoryUnavailable()
	}
	byPosition := make(map[int64]int32)
	for _, department := range organization.Msg.GetDepartments() {
		if !strings.Contains(strings.ToLower(department.GetName()), "кафедр") {
			continue
		}
		for _, sector := range department.GetSectors() {
			for _, position := range sector.GetPositions() {
				byPosition[position.GetId()] = int32(department.GetId())
			}
		}
	}
	var ids []int32
	for _, appointment := range employee.GetAppointments() {
		if id := byPosition[appointment.GetPositionId()]; id > 0 && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids, nil
}

func allEmployeeDepartments(ctx context.Context, users mdmconnect.UserServiceClient) ([]int32, error) {
	organization, err := users.EmployeeOrganizationFetch(ctx, connect.NewRequest(&mdm.EmployeeOrganizationFetchRequest{}))
	if err != nil {
		return nil, directoryUnavailable()
	}
	ids := make([]int32, 0, len(organization.Msg.GetDepartments()))
	for _, department := range organization.Msg.GetDepartments() {
		if department.GetId() > 0 && strings.Contains(strings.ToLower(department.GetName()), "кафедр") {
			ids = append(ids, int32(department.GetId()))
		}
	}
	slices.Sort(ids)
	return ids, nil
}

func directoryUnavailable() error {
	return connect.NewError(connect.CodeUnavailable, errors.New("справочник пользователей недоступен"))
}

func actorFromContext(ctx context.Context) service.Actor {
	actor, _ := ctx.Value(actorKey{}).(service.Actor)
	return actor
}

func require(allowed bool) error {
	if !allowed {
		return connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав"))
	}
	return nil
}
