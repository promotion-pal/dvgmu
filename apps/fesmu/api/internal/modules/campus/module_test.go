package campus

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	du "dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	tu "dvgmu/api/internal/modules/campus/test/utils"
	p "fesmu/contract/fesmu/campus/portal"
	pc "fesmu/contract/fesmu/campus/portal/portalconnect"
	md "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mc "fesmu/contract/mdm/service/serviceconnect"
)

type directoryStub struct{ mc.UserServiceClient }

func (directoryStub) UserFetchByUUID(ctx context.Context, r *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	user := &md.User{Id: 42, Uuid: "known", Status: en.UserStatus_USER_STATUS_ACTIVE}
	if r.Msg.Uuid == "disabled" {
		user.Uuid, user.Status = r.Msg.Uuid, en.UserStatus_USER_STATUS_INACTIVE
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: user}), nil
}

func (directoryStub) StudentFetch(ctx context.Context, r *connect.Request[mdm.StudentFetchRequest]) (*connect.Response[mdm.StudentFetchResponse], error) {
	return connect.NewResponse(&mdm.StudentFetchResponse{Students: []*mdm.StudentWithUser{{Student: &md.Student{Id: 123, UserId: 7, Status: 1, Group: "20309", RecordBook: "2024139"}, User: &md.User{Id: 7}}}}), nil
}

func TestPortalSession(t *testing.T) {
	for _, test := range []struct {
		name, uuid, permission string
		code                   connect.Code
	}{
		{"disabled", "disabled", "test.manage", connect.CodePermissionDenied},
		{"anonymous", "", "", connect.CodeUnauthenticated}, {"wrong MDM identity", "other", "test.current_manage", connect.CodeUnauthenticated}, {"view only", "known", "test.view", connect.CodePermissionDenied}, {"teacher", "known", "test.current_manage", 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			m := &Module{mdm: directoryStub{}}
			mux := http.NewServeMux()
			m.Mount(mux, connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
				return func(ctx context.Context, r connect.AnyRequest) (connect.AnyResponse, error) {
					if test.uuid != "" {
						ctx = auth.WithUser(ctx, &auth.User{UUID: test.uuid, Permissions: []string{test.permission}})
					}
					return next(ctx, r)
				}
			})))
			server := httptest.NewServer(mux)
			defer server.Close()
			c := pc.NewPortalServiceClient(server.Client(), server.URL)
			r, err := c.Students(context.Background(), connect.NewRequest(&p.StudentsRequest{Course: 3}))
			if test.code != 0 {
				if connect.CodeOf(err) != test.code {
					t.Fatalf("expected %v, got %v", test.code, err)
				}
				return
			}
			if err != nil || len(r.Msg.Students) != 1 || r.Msg.Students[0].Student.UserId != 7 {
				t.Fatalf("unexpected directory response %v %v", r, err)
			}
		})
	}
}

func TestSeparateGrants(t *testing.T) {
	m := &Module{}
	ctx := auth.WithUser(context.Background(), &auth.User{UUID: "u", Permissions: []string{"dormitory.view", "test.exam_manage"}})
	ctx = identity.With(ctx, &mdm.UserFetchByUUIDResponse{User: &md.User{Uuid: "u", Id: 42}})
	for perm, want := range map[en.UserPermission]error{en.UserPermission_USER_PERMISSION_DORMITORY_VIEW: nil, en.UserPermission_USER_PERMISSION_DORMITORY_REGISTER: du.ErrPermissionDenied, en.UserPermission_USER_PERMISSION_DORMITORY_MANAGE: du.ErrPermissionDenied, en.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE: nil, en.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE: tu.ErrPermissionDenied, en.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE: tu.ErrPermissionDenied} {
		if err := m.MDMCheckPermission(ctx, 42, perm); !errors.Is(err, want) {
			t.Errorf("%v got %v", perm, err)
		}
	}
	if m.MDMCheckPermission(ctx, 7, en.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE) == nil {
		t.Fatal("actor mismatch")
	}
}

func TestDocumentTemplates(t *testing.T) {
	for _, kind := range []int32{3, 4, 5} {
		filename, _, _ := templateName(kind)
		data, err := templates.ReadFile(filename)
		if err != nil {
			t.Fatal(err)
		}
		fields := map[string]string{}
		for _, key := range []string{"test_title", "discipline", "faculty", "course", "question_count", "generated_at", "audience", "duration", "session_window", "session_date", "started_count", "completed_count", "average_score", "statement_heading", "header_date"} {
			fields[key] = "A & B"
		}
		rows := [][]string{{"1", "Студент", "5"}}
		tables := map[string][][]string{"students": rows, "summary": rows}
		if kind == 3 {
			tables = map[string][][]string{"rows": rows}
		}
		if _, err = renderDOCXWithTables(data, fields, tables); err != nil {
			t.Errorf("%s %v", filename, err)
		}
	}
}
