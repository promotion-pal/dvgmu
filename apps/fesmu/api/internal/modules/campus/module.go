package campus

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/api/internal/auth"
	cg "dvgmu/api/internal/modules/campus/control/grpc"
	cs "dvgmu/api/internal/modules/campus/control/service"
	cr "dvgmu/api/internal/modules/campus/control/storage"
	dg "dvgmu/api/internal/modules/campus/dormitory/grpc"
	ds "dvgmu/api/internal/modules/campus/dormitory/service"
	dr "dvgmu/api/internal/modules/campus/dormitory/storage"
	"dvgmu/api/internal/modules/campus/identity"
	tg "dvgmu/api/internal/modules/campus/test/grpc"
	ts "dvgmu/api/internal/modules/campus/test/service"
	tr "dvgmu/api/internal/modules/campus/test/storage"
	cc "fesmu/contract/fesmu/campus/control/service/serviceconnect"
	dc "fesmu/contract/fesmu/campus/dormitory/service/serviceconnect"
	pc "fesmu/contract/fesmu/campus/portal/portalconnect"
	tc "fesmu/contract/fesmu/campus/test/service/serviceconnect"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mc "fesmu/contract/mdm/service/serviceconnect"
)

type Module struct {
	db  *gorm.DB
	mdm mc.UserServiceClient
}

func New(db *gorm.DB, url string, guard *auth.Interceptor) *Module {
	m := &Module{db: db}
	if url != "" {
		m.mdm = mc.NewUserServiceClient(&http.Client{Timeout: 20 * time.Second}, url)
	}
	if guard != nil {
		guard.Skip[cc.ContentServicePublicContentListProcedure] = true
		guard.Skip[cc.ContentServicePublicContentFetchBySlugProcedure] = true
		for _, name := range services() {
			guard.Access[name] = nil
		}
	}
	return m
}

func services() []string {
	return []string{dc.DormitoryServiceName, tc.TestServiceName, pc.PortalServiceName, cc.ContentServiceName}
}

func (m *Module) resolve(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		switch req.Spec().Procedure {
		case cc.ContentServicePublicContentListProcedure, cc.ContentServicePublicContentFetchBySlugProcedure:
			return next(ctx, req)
		}
		u, ok := auth.UserFromContext(ctx)
		if !ok || u.UUID == "" {
			return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("требуется вход"))
		}
		if m.mdm == nil {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("MDM недоступен"))
		}
		r, e := m.mdm.UserFetchByUUID(ctx, connect.NewRequest(&mdm.UserFetchByUUIDRequest{Uuid: u.UUID}))
		if e != nil {
			return nil, e
		}
		if r.Msg.GetUser().GetStatus() != en.UserStatus_USER_STATUS_ACTIVE {
			return nil, denied
		}
		if strings.HasPrefix(req.Spec().Procedure, "/"+dc.DormitoryServiceName+"/") && !can(ctx, "dormitory.view", "dormitory.manage", "dormitory.edit", "dormitory.generate_docs", "dormitory.register") {
			return nil, denied
		}
		if strings.HasPrefix(req.Spec().Procedure, "/"+tc.TestServiceName+"/") && !u.HasRole(auth.RoleStudent) && !can(ctx, "test.manage", "test.current_manage", "test.exam_manage", "test.results_approve") {
			return nil, denied
		}
		ctx = identity.With(ctx, r.Msg)
		if _, e = identity.ID(ctx); e != nil {
			return nil, e
		}
		return next(ctx, req)
	}
}

func (m *Module) Mount(mux *http.ServeMux, opts ...connect.HandlerOption) []string {
	opts = append(opts, connect.WithInterceptors(connect.UnaryInterceptorFunc(m.resolve)))
	mux.Handle(cc.NewContentServiceHandler(cg.NewContentController(cs.NewContentService(cr.NewContentStorage(m.db))), opts...))
	dorm := dg.NewRegistrationController(ds.NewRegistrationService(dr.NewRegistrationStorage(m.db)), m, m)
	tests := tg.NewTestController(ts.NewTestService(tr.NewTestStorage(m.db), m, m))
	mux.Handle(dc.NewDormitoryServiceHandler(dorm, opts...))
	mux.Handle(tc.NewTestServiceHandler(tests, opts...))
	mux.Handle(pc.NewPortalServiceHandler(m, opts...))
	return services()
}
