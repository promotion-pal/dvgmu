package access

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Applicant struct {
	IsStudent, IsStaff, IsTeacher bool
	IsAdmin                       bool
	ID                            string
	DepartmentID                  string
	FullName                      string
}

// DirectoryProfile is the small, shared MDM view used by task reports.
type DirectoryProfile struct {
	UUID          string
	FullName      string
	DepartmentIDs []int64
}

type ApplicantResolver struct {
	gatewaySecret string
	mdm           serviceconnect.UserServiceClient
	log           *slog.Logger
}

func NewApplicantResolver(gatewaySecret string, client serviceconnect.UserServiceClient, log *slog.Logger) *ApplicantResolver {
	return &ApplicantResolver{gatewaySecret: gatewaySecret, mdm: client, log: log}
}

func (r *ApplicantResolver) SearchActiveEmployees(ctx context.Context, query string) ([]*DirectoryProfile, bool, error) {
	users := make(map[string]*mdmentity.User)
	for _, role := range []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_EMPLOYEE} {
		response, err := r.mdm.UserSearch(ctx, connect.NewRequest(&mdm.UserSearchRequest{Query: query, Limit: 30, Role: role}))
		if err != nil {
			r.log.Warn("could not search employees in MDM", "error", err)
			return nil, false, connect.NewError(connect.CodeUnavailable, errors.New("employee directory is temporarily unavailable"))
		}
		for _, user := range response.Msg.GetUsers() {
			if user.GetStatus() == mdmenum.UserStatus_USER_STATUS_ACTIVE {
				users[user.GetUuid()] = user
			}
		}
	}
	profiles := make([]*DirectoryProfile, 0, len(users))
	for _, user := range users {
		profile := profileFromUser(user)
		if departments, err := r.employeeDepartments(ctx, user.GetUuid()); err == nil {
			profile.DepartmentIDs = departments
		}
		profiles = append(profiles, profile)
	}
	slices.SortFunc(profiles, func(a, b *DirectoryProfile) int { return strings.Compare(a.FullName, b.FullName) })
	hasMore := len(profiles) > 30
	if hasMore {
		profiles = profiles[:30]
	}
	return profiles, hasMore, nil
}

func (r *ApplicantResolver) LookupUserNames(ctx context.Context, ids []string) map[string]string {
	profiles, err := r.LookupDirectoryEntries(ctx, ids)
	if err != nil {
		r.log.Warn("could not load task assignee names from MDM", "error", err)
		return nil
	}
	names := make(map[string]string, len(profiles))
	for id, user := range profiles {
		names[id] = user.FullName
	}
	return names
}

func (r *ApplicantResolver) LookupDirectoryEntries(ctx context.Context, ids []string) (map[string]*DirectoryProfile, error) {
	profiles := make(map[string]*DirectoryProfile, len(ids))
	if len(ids) == 0 {
		return profiles, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	for _, id := range ids {
		response, err := r.mdm.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: id}))
		if err != nil {
			if connect.CodeOf(err) == connect.CodeNotFound {
				continue
			}
			return nil, err
		}
		profile := profileFromUser(response.Msg.GetUser())
		profile.DepartmentIDs, err = r.employeeDepartments(ctx, id)
		if err != nil {
			return nil, err
		}
		profiles[id] = profile
	}
	return profiles, nil
}

func profileFromUser(user *mdmentity.User) *DirectoryProfile {
	name := strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")
	return &DirectoryProfile{UUID: user.GetUuid(), FullName: strings.Join(strings.Fields(name), " ")}
}

func (r *ApplicantResolver) employeeDepartments(ctx context.Context, uuid string) ([]int64, error) {
	response, err := r.mdm.EmployeeDirectoryFetch(ctx, connect.NewRequest(&mdm.EmployeeDirectoryFetchRequest{UserUuid: uuid, Limit: 1}))
	if err != nil {
		return nil, err
	}
	for _, employee := range response.Msg.GetEmployees() {
		if employee.GetUserUuid() == uuid {
			return employee.GetDepartmentIds(), nil
		}
	}
	return nil, nil
}

func (r *ApplicantResolver) Resolve(ctx context.Context, header http.Header) (Applicant, error) {
	profile, err := r.resolveActiveProfile(ctx, header)
	if err != nil {
		return Applicant{}, err
	}
	applicant := applicantFromProfile(profile)
	applicant.DepartmentID = r.DepartmentID(ctx, applicant.ID)
	return applicant, nil
}

func (r *ApplicantResolver) ResolveApplicant(ctx context.Context, uuid string) (Applicant, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return Applicant{}, err
	}
	applicant := applicantFromProfile(profile)
	applicant.DepartmentID = r.DepartmentID(ctx, applicant.ID)
	return applicant, nil
}

func applicantFromProfile(profile *mdmentity.User) Applicant {
	user := profile
	name := strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")
	return Applicant{ID: user.GetUuid(), FullName: strings.Join(strings.Fields(name), " "),
		IsStudent: slices.Contains(user.GetRoles(), mdmenum.UserRole_USER_ROLE_STUDENT),
		IsStaff:   slices.Contains(user.GetRoles(), mdmenum.UserRole_USER_ROLE_EMPLOYEE),
		IsTeacher: false,
		IsAdmin:   slices.Contains(user.GetRoles(), mdmenum.UserRole_USER_ROLE_ADMIN)}
}

func (r *ApplicantResolver) RequireAdmin(ctx context.Context, header http.Header) error {
	profile, err := r.resolveActiveProfile(ctx, header)
	if err != nil {
		return err
	}
	if !slices.Contains(profile.GetRoles(), mdmenum.UserRole_USER_ROLE_ADMIN) {
		return connect.NewError(connect.CodePermissionDenied, errors.New("administrator access required"))
	}
	return nil
}

func (r *ApplicantResolver) RequireActiveUser(ctx context.Context, uuid string) error {
	_, err := r.activeUserProfile(ctx, uuid)
	return err
}

func (r *ApplicantResolver) ActiveUserFullName(ctx context.Context, uuid string) (string, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return "", err
	}
	return applicantFromProfile(profile).FullName, nil
}

func (r *ApplicantResolver) activeUserProfile(ctx context.Context, uuid string) (*mdmentity.User, error) {
	profile, err := r.fetchActiveProfile(ctx, uuid)
	if errors.Is(err, errActiveProfileRequired) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("active user not found"))
	}
	return profile, err
}

func (r *ApplicantResolver) resolveActiveProfile(ctx context.Context, header http.Header) (*mdmentity.User, error) {
	if r.gatewaySecret == "" || subtle.ConstantTimeCompare([]byte(header.Get("X-Gateway-Secret")), []byte(r.gatewaySecret)) != 1 {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("trusted gateway identity required"))
	}
	userID, idErr := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	uuid := strings.TrimSpace(header.Get("X-Authenticated-User-UUID"))
	if idErr != nil || userID <= 0 || uuid == "" {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("gateway user identity is missing"))
	}
	profile, err := r.fetchActiveProfile(ctx, uuid)
	if errors.Is(err, errActiveProfileRequired) {
		return nil, connect.NewError(connect.CodePermissionDenied, err)
	}
	return profile, err
}

var errActiveProfileRequired = errors.New("active MDM profile required")

func (r *ApplicantResolver) fetchActiveProfile(ctx context.Context, uuid string) (*mdmentity.User, error) {
	response, err := r.mdm.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: uuid}))
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return nil, errActiveProfileRequired
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		r.log.Warn("could not load user from MDM", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("user profile is temporarily unavailable"))
	}
	user := response.Msg.GetUser()
	if user.GetUuid() != uuid || user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, errActiveProfileRequired
	}
	return user, nil
}

func (r *ApplicantResolver) DepartmentID(ctx context.Context, uuid string) string {
	ids, err := r.employeeDepartments(ctx, uuid)
	if err != nil || len(ids) != 1 {
		return ""
	}
	return strconv.FormatInt(ids[0], 10)
}
