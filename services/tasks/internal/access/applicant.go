package access

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"fesmu/authsession"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
)

type Applicant struct {
	ID           string
	DepartmentID string
	FullName     string
}

type ApplicantResolver struct {
	verifier  *authsession.Verifier
	mdm       serviceconnect.UserServiceClient
	directory serviceconnect.UserDirectoryServiceClient
	log       *slog.Logger
}

func NewApplicantResolver(verifier *authsession.Verifier, mdm serviceconnect.UserServiceClient, directory serviceconnect.UserDirectoryServiceClient, log *slog.Logger) *ApplicantResolver {
	return &ApplicantResolver{verifier: verifier, mdm: mdm, directory: directory, log: log}
}

func (r *ApplicantResolver) SearchActiveEmployees(ctx context.Context, query string) (*mdm.UserDirectoryFetchResponse, error) {
	request := &mdm.UserDirectoryFetchRequest{
		ProfileKind: "employee", UserStatus: mdmenum.UserStatus_USER_STATUS_ACTIVE, Query: query, Limit: 30,
	}
	response, err := r.directory.UserDirectoryFetch(ctx, connect.NewRequest(request))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		r.log.Warn("could not search employees in MDM", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("employee directory is temporarily unavailable"))
	}
	return response.Msg, nil
}

// LookupUserNames reads only the names needed for a page of already authorized tasks.
func (r *ApplicantResolver) LookupUserNames(ctx context.Context, ids []string) map[string]string {
	if len(ids) == 0 || r.directory == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	response, err := r.directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
		UserUuids: ids, Limit: int32(len(ids)),
	}))
	if err != nil {
		r.log.Warn("could not load task assignee names from MDM", "error", err)
		return nil
	}
	names := make(map[string]string, len(response.Msg.Users))
	for _, user := range response.Msg.Users {
		names[user.Uuid] = strings.TrimSpace(user.FullName)
	}
	return names
}

func (r *ApplicantResolver) Resolve(ctx context.Context, header http.Header) (Applicant, error) {
	profile, err := r.resolveActiveProfile(ctx, header)
	if err != nil {
		return Applicant{}, err
	}
	return applicantFromProfile(profile), nil
}

func (r *ApplicantResolver) ResolveApplicant(ctx context.Context, uuid string) (Applicant, error) {
	profile, err := r.activeUserProfile(ctx, uuid)
	if err != nil {
		return Applicant{}, err
	}
	return applicantFromProfile(profile), nil
}

func applicantFromProfile(profile *mdm.UserFetchByUUIDResponse) Applicant {
	user := profile.GetUser()
	applicant := Applicant{ID: user.GetUuid(), FullName: strings.Join(strings.Fields(strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")), " ")}
	departments := profile.GetDepartments()
	if len(departments) == 1 && departments[0] != mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_UNSPECIFIED {
		applicant.DepartmentID = departments[0].String()
	}
	return applicant
}

func (r *ApplicantResolver) RequireAdmin(ctx context.Context, header http.Header) error {
	profile, err := r.resolveActiveProfile(ctx, header)
	if err != nil {
		return err
	}
	if !slices.Contains(profile.GetUser().GetRoles(), mdmenum.UserRole_USER_ROLE_ADMIN) {
		return connect.NewError(connect.CodePermissionDenied, errors.New("FESMU administrator required"))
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
	user := profile.GetUser()
	name := strings.Join([]string{user.GetLastName(), user.GetFirstName(), user.GetPatronymic()}, " ")
	return strings.Join(strings.Fields(name), " "), nil
}

func (r *ApplicantResolver) activeUserProfile(ctx context.Context, uuid string) (*mdm.UserFetchByUUIDResponse, error) {
	profile, err := r.fetchActiveProfile(ctx, uuid)
	if errors.Is(err, errActiveProfileRequired) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("active FESMU user not found"))
	}
	return profile, err
}

func (r *ApplicantResolver) resolveActiveProfile(ctx context.Context, header http.Header) (*mdm.UserFetchByUUIDResponse, error) {
	identity, err := r.verifier.FromHeader(ctx, header)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnauthenticated, err)
	}
	profile, err := r.fetchActiveProfile(ctx, identity.UUID)
	if errors.Is(err, errActiveProfileRequired) {
		return nil, connect.NewError(connect.CodePermissionDenied, err)
	}
	return profile, err
}

var errActiveProfileRequired = errors.New("active MDM profile required")

func (r *ApplicantResolver) fetchActiveProfile(ctx context.Context, uuid string) (*mdm.UserFetchByUUIDResponse, error) {
	profile, err := r.mdm.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: uuid}))
	if err != nil {
		switch connect.CodeOf(err) {
		case connect.CodeNotFound:
			return nil, errActiveProfileRequired
		case connect.CodeCanceled, connect.CodeDeadlineExceeded:
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
		}
		r.log.Warn("could not load user from MDM", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("user profile is temporarily unavailable"))
	}
	user := profile.Msg.GetUser()
	if user.GetUuid() != uuid || user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, errActiveProfileRequired
	}
	return profile.Msg, nil
}
