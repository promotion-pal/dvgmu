package grpc

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/service"
	portal "fesmu/contract/fesmu/enum/v1"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	rpc "fesmu/contract/schedula/service"
	schedulaconnect "fesmu/contract/schedula/service/serviceconnect"
)

type actorKey struct{}

func Authenticate(token string, users mdmconnect.UserServiceClient, directory mdmconnect.UserDirectoryServiceClient) connect.UnaryInterceptorFunc {
	expected := sha256.Sum256([]byte("Bearer " + token))
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			actual := sha256.Sum256([]byte(req.Header().Get("Authorization")))
			if token == "" || subtle.ConstantTimeCompare(actual[:], expected[:]) != 1 {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется служебный доступ"))
			}
			switch req.Spec().Procedure {
			case schedulaconnect.SchedulaServicePublicScheduleFetchProcedure,
				schedulaconnect.SchedulaServiceTermFetchProcedure,
				schedulaconnect.SchedulaServiceHolidayFetchProcedure:
				return next(ctx, req)
			}
			id := strings.TrimSpace(req.Header().Get("X-Schedula-User"))
			if id == "" {
				return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется вход в личный кабинет"))
			}
			schedule, _ := req.Any().(*rpc.ScheduleFetchRequest)
			actor, err := actorFromMDM(ctx, users, directory, id, schedule, req.Spec().Procedure)
			if err != nil {
				return nil, err
			}
			return next(context.WithValue(ctx, actorKey{}, actor), req)
		}
	}
}

func actorFromMDM(ctx context.Context, users mdmconnect.UserServiceClient, directory mdmconnect.UserDirectoryServiceClient, id string, schedule *rpc.ScheduleFetchRequest, procedure string) (service.Actor, error) {
	response, err := users.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
	if connect.CodeOf(err) == connect.CodeNotFound {
		return service.Actor{}, connect.NewError(connect.CodePermissionDenied, errors.New("учётная запись недоступна"))
	}
	if err != nil {
		return service.Actor{}, directoryUnavailable()
	}
	user := response.Msg.GetUser()
	if user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return service.Actor{}, connect.NewError(connect.CodePermissionDenied, errors.New("учётная запись недоступна"))
	}
	roles := user.GetRoles()
	perms := response.Msg.GetEffectivePermissions()
	admin := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_ADMIN)
	student := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_STUDENT)
	teacher := slices.Contains(roles, mdmenum.UserRole_USER_ROLE_TEACHER)
	can := func(section portal.PermissionSection, write bool) bool {
		name := strings.ToLower(strings.TrimPrefix(section.String(), "PERMISSION_SECTION_"))
		return admin || slices.Contains(perms, name+".post") || !write && slices.Contains(perms, name+".fetch")
	}
	actor := service.Actor{
		ID: id, Student: student, Teacher: teacher,
		Name:               strings.TrimSpace(strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")),
		CanEdit:            can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_DRAFTS, true),
		CanReadPlanRows:    can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_DRAFTS, false),
		CanPublish:         can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_PUBLICATION, true),
		CanReviewChanges:   can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_CHANGES, true),
		CanReviewTransfers: can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_TRANSFER_REVIEW, true),
		CanEditCatalog:     can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_CATALOG, true),
		CanViewReports:     can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_REPORTS, false),
		CanViewFeedback:    can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_FEEDBACK, false),
	}
	actor.CanReadRoomDirectory = actor.CanEdit || actor.CanEditCatalog || can(portal.PermissionSection_PERMISSION_SECTION_INFRASTRUCTURE, false)
	actor.CanImportRooms = actor.CanEdit || actor.CanEditCatalog || can(portal.PermissionSection_PERMISSION_SECTION_INFRASTRUCTURE, true)
	for _, department := range response.Msg.GetDepartments() {
		if service.IsDepartment(int32(department)) {
			actor.Departments = append(actor.Departments, int32(department))
		}
		if faculty, ok := deaneryFaculties[department]; ok {
			actor.ReviewFaculties = append(actor.ReviewFaculties, faculty)
		}
	}
	if can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_ASSIGNMENTS, true) {
		if admin {
			actor.AssignmentDepartments = slices.Clone(allDepartments)
		} else {
			actor.AssignmentDepartments = slices.Clone(actor.Departments)
		}
	}
	for _, d := range response.Msg.GetHeadedDepartments() {
		if slices.Contains(actor.AssignmentDepartments, int32(d)) {
			actor.HeadedDepartments = append(actor.HeadedDepartments, int32(d))
		}
	}
	actor.CanFindSlots = actor.CanEdit || can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE_TESTING, false)
	if procedure == schedulaconnect.SchedulaServiceScheduleFetchProcedure && schedule.GetByGroup() && !schedule.GetUpcomingMoves() && !schedule.GetUpcomingMakeups() {
		return actor, nil
	}
	if procedure == schedulaconnect.SchedulaServiceUnassignedVisibilityFetchProcedure ||
		procedure == schedulaconnect.SchedulaServiceUnassignedVisibilityUpdateProcedure {
		return actor, require(actor.CanEdit && actor.CanPublish)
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
	if !student && !teacher && !actor.CanReadCatalog() && !can(portal.PermissionSection_PERMISSION_SECTION_SCHEDULE, false) {
		if len(actor.AssignmentDepartments) > 0 {
			switch procedure {
			case schedulaconnect.SchedulaServiceMyRoomsFetchProcedure, schedulaconnect.SchedulaServiceMyRoomsSaveProcedure,
				schedulaconnect.SchedulaServiceScheduleFetchProcedure, schedulaconnect.SchedulaServiceDepartmentBoardFetchProcedure, schedulaconnect.SchedulaServiceDepartmentAssignProcedure, schedulaconnect.SchedulaServiceDepartmentMakeupProcedure,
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
	feedback := procedure == schedulaconnect.SchedulaServiceFeedbackStatusFetchProcedure ||
		procedure == schedulaconnect.SchedulaServiceFeedbackSubmitProcedure
	if student && (feedback || schedule != nil && !schedule.CapabilitiesOnly && (schedule.UpcomingMoves || schedule.UpcomingMakeups || !schedule.ByGroup)) {
		groups, err := studentGroups(ctx, directory, id)
		if err != nil {
			return service.Actor{}, err
		}
		actor.Groups = groups
	}
	return actor, nil
}

var allDepartments = func() []int32 {
	var ids []int32
	for id := range mdmenum.UserEmployeeDepartment_name {
		if service.IsDepartment(id) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids
}()

var deaneryFaculties = map[mdmenum.UserEmployeeDepartment]int32{
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA:               10,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_PEDIATRICHESKOGO_FAKULTETA:         20,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_STOMATOLOGICHESKOGO_FAKULTETA:      30,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_FAKULTETA_FARMATSII_I_BIOMEDITSINY: 40,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_MEDIKO_GUMANITARNOGO_FAKULTETA:     71,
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

func RequestLimits() connect.HandlerOption {
	return connect.WithConditionalHandlerOptions(func(spec connect.Spec) []connect.HandlerOption {
		if spec.Procedure == schedulaconnect.SchedulaServiceUnassignedVisibilityUpdateProcedure {
			return []connect.HandlerOption{connect.WithReadMaxBytes(8 << 20)}
		}
		return []connect.HandlerOption{connect.WithReadMaxBytes(1 << 20)}
	})
}
