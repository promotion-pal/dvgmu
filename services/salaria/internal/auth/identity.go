package auth

import (
	"context"
	"crypto/subtle"
	"github.com/google/uuid"
	"net/http"
	"strings"
)

const RoleStaff = "EMPLOYEE"
const RoleAdmin = "ADMIN"

type identityKey struct{}
type User struct {
	UUID  string
	Roles []string
}

func UserFromContext(ctx context.Context) (*User, bool) {
	u, ok := ctx.Value(identityKey{}).(*User)
	return u, ok
}
func Gateway(secret string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, err := uuid.Parse(r.Header.Get("X-Authenticated-User-UUID"))
		if err != nil || id == uuid.Nil || len(secret) < 32 || subtle.ConstantTimeCompare([]byte(secret), []byte(r.Header.Get("X-Gateway-Secret"))) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		user := &User{UUID: id.String()}
		for _, role := range strings.Split(r.Header.Get("X-Authenticated-Roles"), ",") {
			user.Roles = append(user.Roles, strings.TrimPrefix(strings.TrimSpace(role), "USER_ROLE_"))
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, user)))
	})
}
