package facilities

import (
	"net/http"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/proxy"
	api "fesmu/contract/facilities/service/serviceconnect"
	enum "fesmu/contract/fesmu/enum/v1"
)

type Module struct {
	links      *roomLinks
	url, token string
	auth       *auth.Interceptor
}

func New(url, token string, interceptor *auth.Interceptor) *Module {
	return &Module{url: url, token: token, auth: interceptor}
}

func (m *Module) Mount(mux *http.ServeMux, _ ...connect.HandlerOption) []string {
	if m.auth == nil || m.token == "" || m.url == "" {
		return nil
	}
	mux.Handle("GET /facilities/map", m.auth.HTTPMiddleware(http.HandlerFunc(m.basicMap)))
	mux.Handle("GET /facilities/map/plan", m.auth.HTTPMiddleware(http.HandlerFunc(fullPlan)))
	procedures := []string{
		api.RoomServiceRoomFetchProcedure, api.RoomServiceRoomByIDProcedure, api.RoomServiceRoomChangesFetchProcedure,
		api.RoomServiceRoomSaveProcedure, api.RoomServiceRoomProfileSaveProcedure, api.RoomServiceRoomArchiveProcedure, api.RoomServiceRoomDepartmentSaveProcedure,
		api.RoomServiceSiteFetchProcedure, api.RoomServiceSiteSaveProcedure, api.RoomServiceRoomTypeFetchProcedure,
		api.RoomServiceRoomEquipmentFetchProcedure, api.RoomServiceRoomEquipmentSaveProcedure,
		api.RoomServiceRoomEquipmentDeleteProcedure,
		api.RoomServiceSiteArchiveProcedure,
	}
	upstream := proxy.WithBearer(proxy.NewServicePassthrough(m.url), m.token, procedures...)
	mux.Handle("/"+api.RoomServiceName+"/", m.auth.HTTPMiddleware(proxy.AllowProcedures(authorize(upstream), procedures...)))
	if m.links != nil {
		return m.mountLinks(mux)
	}
	return []string{api.RoomServiceName}
}

func authorize(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := auth.UserFromContext(r.Context())
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var canUseForScheduling bool
		switch r.URL.Path {
		case api.RoomServiceRoomFetchProcedure, api.RoomServiceRoomByIDProcedure, api.RoomServiceRoomDepartmentSaveProcedure,
			api.RoomServiceSiteFetchProcedure, api.RoomServiceRoomTypeFetchProcedure, api.RoomServiceRoomEquipmentFetchProcedure:
			canUseForScheduling = user.Can(enum.PermissionSection_PERMISSION_SECTION_SCHEDULE_DRAFTS, auth.ActionPost)
		}
		if !user.Can(auth.SectionInfrastructure, auth.ActionOf(r.URL.Path)) && !user.Can(enum.PermissionSection_PERMISSION_SECTION_SCHEDULE_CATALOG, auth.ActionPost) && !canUseForScheduling {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		r = r.Clone(r.Context())
		r.Header.Del("Cookie")
		w.Header().Set("Cache-Control", "private, no-store")
		next.ServeHTTP(w, r)
	})
}
