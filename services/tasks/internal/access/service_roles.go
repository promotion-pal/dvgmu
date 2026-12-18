package access

import (
	"context"
	"slices"
)

type applicantKey struct{}

// WithApplicant carries the verified applicant, including when a registrar
// files on someone else's behalf. Never populate this from form fields.
func WithApplicant(ctx context.Context, a Applicant) context.Context {
	return context.WithValue(ctx, applicantKey{}, a)
}

func CurrentApplicant(ctx context.Context) Applicant {
	a, _ := ctx.Value(applicantKey{}).(Applicant)
	return a
}

func (a Applicant) ServiceRoles() []string {
	roles := []string{"all"}
	if a.IsStudent {
		roles = append(roles, "student")
	}
	if a.IsStaff {
		roles = append(roles, "staff")
	}
	if a.IsTeacher {
		roles = append(roles, "teacher")
	}
	return roles
}

func (a Applicant) CanApply(role string) bool {
	return slices.Contains(a.ServiceRoles(), role)
}
