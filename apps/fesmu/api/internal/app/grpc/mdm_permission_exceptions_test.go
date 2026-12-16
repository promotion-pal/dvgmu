package grpc

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"dvgmu/api/internal/auth"
	mdm "fesmu/contract/mdm/service/serviceconnect"
)

func TestMDMPermissionExceptionsRequireAdmin(t *testing.T) {
	admin := &auth.User{UUID: "admin", Roles: []string{auth.RoleAdmin}}
	staff := &auth.User{UUID: "staff", Roles: []string{auth.RoleStaff}, Permissions: []string{"certificate.post"}}
	for _, path := range []string{
		mdm.UserServiceUserPermissionExceptionsFetchProcedure,
		mdm.UserServiceUserPermissionExceptionSaveProcedure,
		mdm.UserServiceUserPermissionExceptionDeleteProcedure,
	} {
		for _, tc := range []struct {
			user   *auth.User
			token  string
			status int
		}{{nil, "secret", 401}, {staff, "secret", 403}, {admin, "", 503}, {admin, "secret", 200}} {
			req := httptest.NewRequest(http.MethodPost, path, nil)
			if tc.user != nil {
				req = req.WithContext(auth.WithUser(req.Context(), tc.user))
			}
			req.Header.Set("X-MDM-Admin-UUID", "spoofed")
			req.Header.Set("Authorization", "Bearer spoofed")
			recorder := httptest.NewRecorder()
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer secret" || r.Header.Get("X-MDM-Admin-UUID") != "admin" {
					t.Error("identity was not overwritten by the gateway")
				}
				w.WriteHeader(200)
			})
			mdmAccess(mdmPermissionExceptions(next, tc.token)).ServeHTTP(recorder, req)
			if recorder.Code != tc.status {
				t.Errorf("%s: got %d, want %d", path, recorder.Code, tc.status)
			}
		}
	}
}
