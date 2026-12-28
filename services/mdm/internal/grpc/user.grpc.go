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
	"dvgmu/mdm/internal/domain/models"
	internalservice "dvgmu/mdm/internal/service"
	"dvgmu/mdm/internal/utils"
	entity "fesmu/contract/mdm/entity"
	enum "fesmu/contract/mdm/enum"
	servicepb "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type UserController struct {
	service              *internalservice.UserService
	students             *internalservice.StudentService
	employees            *internalservice.EmployeeService
	dormitory            *internalservice.DormitoryService
	internalServiceToken string
	gatewaySharedSecret  string
}

const adminRole = "USER_ROLE_ADMIN"

func NewUserController(userService *internalservice.UserService, studentService *internalservice.StudentService, employeeService *internalservice.EmployeeService, dormitoryService *internalservice.DormitoryService, internalServiceToken, gatewaySharedSecret string) *UserController {
	return &UserController{service: userService, students: studentService, employees: employeeService, dormitory: dormitoryService, internalServiceToken: internalServiceToken, gatewaySharedSecret: gatewaySharedSecret}
}

func (c *UserController) EmployeeFetchByUserID(ctx context.Context, req *connect.Request[servicepb.EmployeeFetchByUserIDRequest]) (*connect.Response[servicepb.EmployeeFetchByUserIDResponse], error) {
	if err := c.authorize(req.Header(), req.Msg.GetUserId(), false, true); err != nil {
		return nil, err
	}
	employee, err := c.employees.FetchByUserID(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.EmployeeFetchByUserIDResponse{}
	if employee != nil {
		response.Employee = employee.ToProto()
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) EmployeeDirectoryFetch(ctx context.Context, req *connect.Request[servicepb.EmployeeDirectoryFetchRequest]) (*connect.Response[servicepb.EmployeeDirectoryFetchResponse], error) {
	internal := req.Header().Get("X-Internal-Service-Token")
	if c.internalServiceToken == "" || subtle.ConstantTimeCompare([]byte(internal), []byte(c.internalServiceToken)) != 1 {
		if err := c.authorizeAnyPermission(req.Header(), enum.UserPermission_USER_PERMISSION_SCHEDULE_DRAFTS, enum.UserPermission_USER_PERMISSION_SCHEDULE_ASSIGNMENTS); err != nil {
			return nil, err
		}
	}
	items, err := c.employees.Directory(ctx, req.Msg.GetAfterUserId(), int(req.Msg.GetLimit()), req.Msg.GetDepartmentId(), req.Msg.GetUserUuid())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.EmployeeDirectoryFetchResponse{Employees: make([]*servicepb.EmployeeDirectoryEntry, 0, len(items))}
	for _, item := range items {
		response.Employees = append(response.Employees, &servicepb.EmployeeDirectoryEntry{UserId: item.UserID, UserUuid: item.UUID, FullName: item.FullName, DepartmentIds: item.DepartmentIDs})
		response.NextAfterUserId = item.UserID
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) EmployeeUpsert(ctx context.Context, req *connect.Request[servicepb.EmployeeUpsertRequest]) (*connect.Response[servicepb.EmployeeUpsertResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	employee, err := c.employees.Upsert(ctx, req.Msg.GetUserId(), req.Msg.GetPositionId(), req.Msg.GetStatus())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.EmployeeUpsertResponse{Employee: employee.ToProto()}), nil
}

func (c *UserController) EmployeeOrganizationFetch(ctx context.Context, req *connect.Request[servicepb.EmployeeOrganizationFetchRequest]) (*connect.Response[servicepb.EmployeeOrganizationFetchResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	departments, err := c.employees.Organization(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.EmployeeOrganizationFetchResponse{}
	for i := range departments {
		response.Departments = append(response.Departments, departments[i].ToProto())
	}
	return connect.NewResponse(response), nil
}
func (c *UserController) EmployeeDepartmentSave(ctx context.Context, req *connect.Request[servicepb.EmployeeDepartmentSaveRequest]) (*connect.Response[servicepb.EmployeeDepartmentSaveResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	item, err := c.employees.SaveDepartment(ctx, req.Msg.GetId(), req.Msg.GetName())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.EmployeeDepartmentSaveResponse{Department: &entity.EmployeeDepartment{Id: item.ID, Name: item.Name}}), nil
}
func (c *UserController) EmployeeSectorSave(ctx context.Context, req *connect.Request[servicepb.EmployeeSectorSaveRequest]) (*connect.Response[servicepb.EmployeeSectorSaveResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	item, err := c.employees.SaveSector(ctx, req.Msg.GetId(), req.Msg.GetDepartmentId(), req.Msg.GetName())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.EmployeeSectorSaveResponse{Sector: item.ToProto()}), nil
}
func (c *UserController) EmployeePositionSave(ctx context.Context, req *connect.Request[servicepb.EmployeePositionSaveRequest]) (*connect.Response[servicepb.EmployeePositionSaveResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	item, err := c.employees.SavePosition(ctx, req.Msg.GetId(), req.Msg.GetSectorId(), req.Msg.GetName())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.EmployeePositionSaveResponse{Position: item.ToProto()}), nil
}

func (c *UserController) DormitoryUpsert(ctx context.Context, req *connect.Request[servicepb.DormitoryUpsertRequest]) (*connect.Response[servicepb.DormitoryUpsertResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	profile, err := c.dormitory.Upsert(ctx, req.Msg.GetUserId(), req.Msg.GetBuilding(), req.Msg.GetRoom(), req.Msg.GetIsResident())
	if err != nil {
		return nil, userError(err)
	}
	response := &servicepb.DormitoryUpsertResponse{}
	if profile != nil {
		response.Dormitory = profile.ToProto()
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) DormitoryFetchByUserIDs(ctx context.Context, req *connect.Request[servicepb.DormitoryFetchByUserIDsRequest]) (*connect.Response[servicepb.DormitoryFetchByUserIDsResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	profiles, err := c.dormitory.FetchByUserIDs(ctx, req.Msg.GetUserIds())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.DormitoryFetchByUserIDsResponse{Dormitories: make([]*entity.Dormitory, 0, len(profiles))}
	for i := range profiles {
		response.Dormitories = append(response.Dormitories, profiles[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) StudentFetchByUserID(ctx context.Context, req *connect.Request[servicepb.StudentFetchByUserIDRequest]) (*connect.Response[servicepb.StudentFetchByUserIDResponse], error) {
	if err := c.authorize(req.Header(), req.Msg.GetUserId(), false, true); err != nil {
		return nil, err
	}
	students, err := c.students.FetchByUserID(ctx, req.Msg.GetUserId())
	if err != nil {
		return nil, studentError(err)
	}
	response := &servicepb.StudentFetchByUserIDResponse{Students: make([]*entity.Student, 0, len(students))}
	for i := range students {
		response.Students = append(response.Students, students[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) StudentFetchByRecordBook(ctx context.Context, req *connect.Request[servicepb.StudentFetchByRecordBookRequest]) (*connect.Response[servicepb.StudentFetchByRecordBookResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	students, err := c.students.FetchByRecordBook(ctx, req.Msg.GetRecordBook())
	if err != nil {
		return nil, studentError(err)
	}
	response := &servicepb.StudentFetchByRecordBookResponse{Students: make([]*entity.Student, 0, len(students))}
	for i := range students {
		response.Students = append(response.Students, students[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) StudentUpsert(ctx context.Context, req *connect.Request[servicepb.StudentUpsertRequest]) (*connect.Response[servicepb.StudentUpsertResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	education := make([]models.StudentEducationRecord, 0, len(req.Msg.GetEducation()))
	for _, record := range req.Msg.GetEducation() {
		if record == nil {
			continue
		}
		lessonDate := time.Time{}
		if record.GetLessonDate() != nil {
			lessonDate = record.GetLessonDate().AsTime()
		}
		education = append(education, models.StudentEducationRecord{
			Subject: strings.TrimSpace(record.GetSubject()), Teacher: strings.TrimSpace(record.GetTeacher()),
			Semester: strings.TrimSpace(record.GetSemester()), LessonDate: lessonDate, Grade: record.GetGrade(),
			Attendance: record.GetAttendance(), AbsenceReason: record.GetAbsenceReason(), Note: strings.TrimSpace(record.GetNote()),
		})
	}
	student, err := c.students.Upsert(ctx, req.Msg.GetId(), req.Msg.GetUserId(), req.Msg.GetGroup(), req.Msg.GetRecordBook(), req.Msg.GetStatus(), req.Msg.GetEducationForm(), education)
	if err != nil {
		return nil, studentError(err)
	}
	return connect.NewResponse(&servicepb.StudentUpsertResponse{Student: student.ToProto()}), nil
}

func studentError(err error) error {
	if errors.Is(err, utils.ErrStudentNotFound) {
		return connect.NewError(connect.CodeNotFound, err)
	}
	if errors.Is(err, utils.ErrInvalidUser) {
		return connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewError(connect.CodeInternal, err)
}

func (c *UserController) UserFetch(ctx context.Context, req *connect.Request[servicepb.UserFetchRequest]) (*connect.Response[servicepb.UserFetchResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	users, err := c.service.Fetch(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.UserFetchResponse{Users: make([]*entity.User, 0, len(users))}
	for i := range users {
		response.Users = append(response.Users, users[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) UserFetchByID(ctx context.Context, req *connect.Request[servicepb.UserFetchByIDRequest]) (*connect.Response[servicepb.UserFetchByIDResponse], error) {
	if err := c.authorize(req.Header(), req.Msg.GetId(), false, true); err != nil {
		return nil, err
	}
	user, err := c.service.FetchByID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserFetchByIDResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserFetchByUUID(ctx context.Context, req *connect.Request[servicepb.UserFetchByUUIDRequest]) (*connect.Response[servicepb.UserFetchByUUIDResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	user, err := c.service.FetchByUUID(ctx, req.Msg.GetUuid())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserFetchByUUIDResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserFetchByIDs(ctx context.Context, req *connect.Request[servicepb.UserFetchByIDsRequest]) (*connect.Response[servicepb.UserFetchByIDsResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	users, err := c.service.FetchByIDs(ctx, req.Msg.GetIds())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.UserFetchByIDsResponse{Users: make([]*entity.User, 0, len(users))}
	for i := range users {
		response.Users = append(response.Users, users[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) UserSearch(ctx context.Context, req *connect.Request[servicepb.UserSearchRequest]) (*connect.Response[servicepb.UserSearchResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	users, err := c.service.Search(ctx, req.Msg.GetQuery(), int(req.Msg.GetLimit()), req.Msg.GetRole())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.UserSearchResponse{Users: make([]*entity.User, 0, len(users))}
	for i := range users {
		response.Users = append(response.Users, users[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) StudentDirectorySearch(ctx context.Context, req *connect.Request[servicepb.StudentDirectorySearchRequest]) (*connect.Response[servicepb.StudentDirectorySearchResponse], error) {
	if err := c.authorizeAnyPermission(req.Header(), enum.UserPermission_USER_PERMISSION_DEAN_STUDENTS_VIEW, enum.UserPermission_USER_PERMISSION_TEST_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE); err != nil {
		return nil, err
	}
	students, err := c.students.SearchDirectory(ctx, req.Msg.GetQuery(), req.Msg.GetFacultyCode(), req.Msg.GetStudentGroup(), int(req.Msg.GetLimit()))
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	groups, err := c.students.ListDirectoryGroups(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	faculties := models.FacultyDirectory()
	response := &servicepb.StudentDirectorySearchResponse{
		Students:  make([]*entity.UserFull, 0, len(students)),
		Faculties: make([]*servicepb.StudentDirectoryFaculty, 0, len(faculties)),
		Groups:    groups,
	}
	for _, faculty := range faculties {
		response.Faculties = append(response.Faculties, &servicepb.StudentDirectoryFaculty{Code: faculty.Code, Name: faculty.Name})
	}
	for i := range students {
		response.Students = append(response.Students, &entity.UserFull{User: students[i].User.ToProto(), Student: students[i].ToProto()})
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) StudentGroupsList(ctx context.Context, req *connect.Request[servicepb.StudentGroupsListRequest]) (*connect.Response[servicepb.StudentGroupsListResponse], error) {
	if err := c.authorizeAnyPermission(req.Header(), enum.UserPermission_USER_PERMISSION_DEAN_STUDENTS_VIEW, enum.UserPermission_USER_PERMISSION_TEST_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE); err != nil {
		return nil, err
	}
	groups, err := c.students.ListGroupsByFacultyCourse(ctx, int32(req.Msg.GetFaculty()), int32(req.Msg.GetCourse()))
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.StudentGroupsListResponse{Groups: groups}), nil
}

func (c *UserController) StudentGroupMembersList(ctx context.Context, req *connect.Request[servicepb.StudentGroupMembersListRequest]) (*connect.Response[servicepb.StudentGroupMembersListResponse], error) {
	if err := c.authorizeAnyPermission(req.Header(), enum.UserPermission_USER_PERMISSION_DEAN_STUDENTS_VIEW, enum.UserPermission_USER_PERMISSION_TEST_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE, enum.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE); err != nil {
		return nil, err
	}
	students, err := c.students.ListGroupMembers(ctx, int32(req.Msg.GetFaculty()), int32(req.Msg.GetCourse()), req.Msg.GetGroupCodes())
	if err != nil {
		return nil, userError(err)
	}
	response := &servicepb.StudentGroupMembersListResponse{Students: make([]*servicepb.StudentGroupMember, 0, len(students))}
	for i := range students {
		user := students[i].User
		fullName := strings.TrimSpace(strings.Join([]string{user.LastName, user.FirstName, user.Patronymic}, " "))
		response.Students = append(response.Students, &servicepb.StudentGroupMember{UserId: students[i].UserID, FullName: fullName, GroupCode: students[i].CanonicalGroupCode(), RecordBook: strings.TrimSpace(students[i].RecordBook)})
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) authorizeAnyPermission(header http.Header, permissions ...enum.UserPermission) error {
	internal := header.Get("X-Internal-Service-Token")
	if c.internalServiceToken != "" && subtle.ConstantTimeCompare([]byte(internal), []byte(c.internalServiceToken)) == 1 {
		return nil
	}
	if err := c.authorize(header, 0, false, false); err != nil {
		return err
	}
	for _, role := range strings.Split(header.Get("X-Authenticated-Roles"), ",") {
		if strings.TrimSpace(role) == adminRole {
			return nil
		}
	}
	granted := make(map[string]struct{})
	for _, value := range strings.Split(header.Get("X-Authenticated-Permissions"), ",") {
		granted[strings.TrimSpace(value)] = struct{}{}
	}
	for _, permission := range permissions {
		if _, ok := granted[permission.String()]; ok {
			return nil
		}
	}
	return connect.NewError(connect.CodePermissionDenied, utils.ErrUserAccessDenied)
}

func (c *UserController) authorizePermission(header http.Header, permission enum.UserPermission) error {
	if err := c.authorize(header, 0, false, false); err != nil {
		return err
	}
	if strings.Contains(header.Get("X-Authenticated-Roles"), adminRole) {
		return nil
	}
	for _, value := range strings.Split(header.Get("X-Authenticated-Permissions"), ",") {
		if strings.TrimSpace(value) == permission.String() {
			return nil
		}
	}
	return connect.NewError(connect.CodePermissionDenied, utils.ErrUserAccessDenied)
}

func (c *UserController) UserFullFetchByID(ctx context.Context, req *connect.Request[servicepb.UserFullFetchByIDRequest]) (*connect.Response[servicepb.UserFullFetchByIDResponse], error) {
	if err := c.authorize(req.Header(), req.Msg.GetId(), false, true); err != nil {
		return nil, err
	}
	user, err := c.service.FetchByID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, userError(err)
	}
	full := &entity.UserFull{User: user.ToProto()}
	students, err := c.students.FetchByUserID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, studentError(err)
	}
	for i := range students {
		if full.Student == nil || students[i].Status == enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
			full.Student = students[i].ToProto()
			if students[i].Status == enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING {
				break
			}
		}
	}
	employee, err := c.employees.FetchByUserID(ctx, req.Msg.GetId())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if employee != nil {
		full.Employee = employee.ToProto()
	}
	if profile, fetchErr := c.dormitory.FetchByUserID(ctx, req.Msg.GetId()); fetchErr != nil {
		return nil, connect.NewError(connect.CodeInternal, fetchErr)
	} else if profile != nil {
		full.Dormitory = profile.ToProto()
	}
	return connect.NewResponse(&servicepb.UserFullFetchByIDResponse{UserFull: full}), nil
}

func (c *UserController) UserCreate(ctx context.Context, req *connect.Request[servicepb.UserCreateRequest]) (*connect.Response[servicepb.UserCreateResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	user, err := c.service.Create(ctx, userParams(req.Msg.GetFirstName(), req.Msg.GetLastName(), req.Msg.Patronymic, req.Msg.GetEmail(), req.Msg.Phone, req.Msg.GetBirthday()))
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserCreateResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserUpdate(ctx context.Context, req *connect.Request[servicepb.UserUpdateRequest]) (*connect.Response[servicepb.UserUpdateResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	user, err := c.service.Update(ctx, req.Msg.GetId(), userParams(req.Msg.GetFirstName(), req.Msg.GetLastName(), req.Msg.Patronymic, req.Msg.GetEmail(), req.Msg.Phone, req.Msg.GetBirthday()), req.Msg.GetStatus())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserUpdateResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserRolesSet(ctx context.Context, req *connect.Request[servicepb.UserRolesSetRequest]) (*connect.Response[servicepb.UserRolesSetResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	user, err := c.service.RolesSet(ctx, req.Msg.GetId(), req.Msg.GetRoles())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserRolesSetResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserPermissionsSet(ctx context.Context, req *connect.Request[servicepb.UserPermissionsSetRequest]) (*connect.Response[servicepb.UserPermissionsSetResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	user, err := c.service.PermissionsSet(ctx, req.Msg.GetId(), req.Msg.GetPermissions())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserPermissionsSetResponse{User: user.ToProto()}), nil
}

func (c *UserController) UserPermissionGroupsSet(ctx context.Context, req *connect.Request[servicepb.UserPermissionGroupsSetRequest]) (*connect.Response[servicepb.UserPermissionGroupsSetResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	actorUserID, err := strconv.ParseInt(req.Header().Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || actorUserID <= 0 {
		return nil, connect.NewError(connect.CodeUnauthenticated, utils.ErrAuthenticatedIdentityRequired)
	}
	user, err := c.service.UserPermissionGroupsSet(ctx, req.Msg.GetUserId(), actorUserID, req.Msg.GetGroupIds(), req.Msg.GetClearDirectPermissions())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.UserPermissionGroupsSetResponse{User: user.ToProto()}), nil
}

func (c *UserController) PermissionGroupsFetch(ctx context.Context, req *connect.Request[servicepb.PermissionGroupsFetchRequest]) (*connect.Response[servicepb.PermissionGroupsFetchResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	groups, err := c.service.PermissionGroupsFetch(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.PermissionGroupsFetchResponse{Groups: make([]*entity.PermissionGroup, 0, len(groups))}
	for i := range groups {
		response.Groups = append(response.Groups, groups[i].ToProto())
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) PermissionGroupMembersFetch(ctx context.Context, req *connect.Request[servicepb.PermissionGroupMembersFetchRequest]) (*connect.Response[servicepb.PermissionGroupMembersFetchResponse], error) {
	if err := c.authorize(req.Header(), 0, false, true); err != nil {
		return nil, err
	}
	found, userUUIDs, err := c.service.PermissionGroupMembersFetch(ctx, req.Msg.GetGroupId())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&servicepb.PermissionGroupMembersFetchResponse{Found: found, UserUuids: userUUIDs}), nil
}

func (c *UserController) PermissionGroupsForEmployeeDutyFetch(ctx context.Context, req *connect.Request[servicepb.PermissionGroupsForEmployeeDutyFetchRequest]) (*connect.Response[servicepb.PermissionGroupsForEmployeeDutyFetchResponse], error) {
	if err := c.requireInternalService(req.Header()); err != nil {
		return nil, err
	}
	groups, err := c.service.PermissionGroupsFetch(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	response := &servicepb.PermissionGroupsForEmployeeDutyFetchResponse{}
	for i := range groups {
		for _, permission := range groups[i].Permissions {
			if permission.Permission == enum.UserPermission_USER_PERMISSION_DORMITORY_EMPLOYEE_REGISTER {
				response.Groups = append(response.Groups, groups[i].ToProto())
				break
			}
		}
	}
	return connect.NewResponse(response), nil
}

func (c *UserController) PermissionGroupMemberAdd(ctx context.Context, req *connect.Request[servicepb.PermissionGroupMemberAddRequest]) (*connect.Response[servicepb.PermissionGroupMemberAddResponse], error) {
	if err := c.requireInternalService(req.Header()); err != nil {
		return nil, err
	}
	added, err := c.service.PermissionGroupMemberAdd(ctx, req.Msg.GetUserId(), req.Msg.GetGroupId(), req.Msg.GetActorUserId(), req.Msg.GetSourceRequestId())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.PermissionGroupMemberAddResponse{Added: added}), nil
}

func (c *UserController) requireInternalService(header http.Header) error {
	internal := header.Get("X-Internal-Service-Token")
	if c.internalServiceToken == "" || subtle.ConstantTimeCompare([]byte(internal), []byte(c.internalServiceToken)) != 1 {
		return connect.NewError(connect.CodeUnauthenticated, utils.ErrGatewayIdentityRequired)
	}
	return nil
}

func (c *UserController) PermissionGroupSave(ctx context.Context, req *connect.Request[servicepb.PermissionGroupSaveRequest]) (*connect.Response[servicepb.PermissionGroupSaveResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	group, err := c.service.PermissionGroupSave(ctx, req.Msg.GetId(), req.Msg.GetName(), req.Msg.GetDescription(), req.Msg.GetPermissions())
	if err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.PermissionGroupSaveResponse{Group: group.ToProto()}), nil
}

func (c *UserController) PermissionGroupDelete(ctx context.Context, req *connect.Request[servicepb.PermissionGroupDeleteRequest]) (*connect.Response[servicepb.PermissionGroupDeleteResponse], error) {
	if err := c.authorize(req.Header(), 0, true, false); err != nil {
		return nil, err
	}
	if err := c.service.PermissionGroupDelete(ctx, req.Msg.GetId()); err != nil {
		return nil, userError(err)
	}
	return connect.NewResponse(&servicepb.PermissionGroupDeleteResponse{}), nil
}

func (c *UserController) authorize(header http.Header, targetUserID int64, adminOnly, allowInternalRead bool) error {
	internal := header.Get("X-Internal-Service-Token")
	if allowInternalRead && c.internalServiceToken != "" && subtle.ConstantTimeCompare([]byte(internal), []byte(c.internalServiceToken)) == 1 {
		return nil
	}
	shared := header.Get("X-Gateway-Secret")
	if c.gatewaySharedSecret == "" || subtle.ConstantTimeCompare([]byte(shared), []byte(c.gatewaySharedSecret)) != 1 {
		return connect.NewError(connect.CodeUnauthenticated, utils.ErrGatewayIdentityRequired)
	}
	userID, err := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || userID <= 0 {
		return connect.NewError(connect.CodeUnauthenticated, utils.ErrAuthenticatedIdentityRequired)
	}
	admin := false
	for _, role := range strings.Split(header.Get("X-Authenticated-Roles"), ",") {
		if role == adminRole {
			admin = true
			break
		}
	}
	if adminOnly && !admin || targetUserID > 0 && targetUserID != userID && !admin {
		return connect.NewError(connect.CodePermissionDenied, utils.ErrUserAccessDenied)
	}
	return nil
}

func userParams(firstName, lastName string, patronymic *string, email string, phone *string, birthday *timestamppb.Timestamp) models.UserCreateParams {
	params := models.UserCreateParams{
		FirstName: firstName,
		LastName:  lastName,
	}
	if patronymic != nil {
		params.Patronymic = *patronymic
	}
	params.Email = email
	if phone != nil {
		params.Phone = phone
	}
	if birthday != nil {
		value := birthday.AsTime()
		params.Birthday = &value
	}
	return params
}

func userError(err error) error {
	switch {
	case errors.Is(err, utils.ErrUserNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrUserAlreadyExists):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, utils.ErrInvalidUser):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrInvalidRole):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrInvalidPermission):
		return connect.NewError(connect.CodeInvalidArgument, err)
	case errors.Is(err, utils.ErrPermissionGroupNotFound):
		return connect.NewError(connect.CodeNotFound, err)
	case errors.Is(err, utils.ErrPermissionGroupAlreadyExists):
		return connect.NewError(connect.CodeAlreadyExists, err)
	case errors.Is(err, utils.ErrPermissionGroupAssigned):
		return connect.NewError(connect.CodeFailedPrecondition, err)
	default:
		return connect.NewError(connect.CodeInternal, err)
	}
}
