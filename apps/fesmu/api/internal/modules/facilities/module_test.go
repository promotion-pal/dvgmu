package facilities

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"dvgmu/api/internal/auth"
	api "fesmu/contract/facilities/service/serviceconnect"
)

func TestRoomAccess(t *testing.T) {
	for _, tc := range []struct {
		perm, procedure string
		status          int
	}{
		{"", api.RoomServiceRoomFetchProcedure, 403},
		{"", api.RoomServiceRoomTypeFetchProcedure, 403},
		{"infrastructure.fetch", api.RoomServiceRoomFetchProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomTypeFetchProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomEquipmentFetchProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomEquipmentSaveProcedure, 403},
		{"infrastructure.post", api.RoomServiceRoomEquipmentSaveProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomEquipmentDeleteProcedure, 403},
		{"infrastructure.post", api.RoomServiceRoomEquipmentDeleteProcedure, 204},
		{"schedule_catalog.post", api.RoomServiceRoomEquipmentDeleteProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomArchiveProcedure, 403},
		{"infrastructure.post", api.RoomServiceRoomSaveProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomProfileSaveProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomProfileSaveProcedure, 403},
		{"infrastructure.post", api.RoomServiceRoomProfileSaveProcedure, 204},
		{"schedule_catalog.post", api.RoomServiceRoomProfileSaveProcedure, 204},
		{"schedule_catalog.post", api.RoomServiceRoomArchiveProcedure, 204},
		{"schedule_drafts.post", api.RoomServiceRoomFetchProcedure, 204},
		{"schedule_drafts.post", api.RoomServiceRoomTypeFetchProcedure, 204},
		{"schedule_drafts.post", api.RoomServiceRoomEquipmentFetchProcedure, 204},
		{"schedule_drafts.post", api.RoomServiceRoomEquipmentSaveProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomEquipmentDeleteProcedure, 403},
		{"schedule_drafts.fetch", api.RoomServiceRoomFetchProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomChangesFetchProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomSaveProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomArchiveProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceRoomDepartmentSaveProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceRoomDepartmentSaveProcedure, 403},
		{"infrastructure.fetch", api.RoomServiceSiteFetchProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceSiteSaveProcedure, 403},
		{"schedule_catalog.post", api.RoomServiceSiteSaveProcedure, 204},
		{"infrastructure.fetch", api.RoomServiceSiteArchiveProcedure, 403},
		{"schedule_drafts.post", api.RoomServiceSiteArchiveProcedure, 403},
		{"infrastructure.post", api.RoomServiceSiteArchiveProcedure, 204},
		{"schedule_catalog.post", api.RoomServiceSiteArchiveProcedure, 204},
	} {
		r := httptest.NewRequest(http.MethodPost, tc.procedure, nil)
		r.Header.Set("Cookie", "test=1")
		r = r.WithContext(auth.WithUser(r.Context(), &auth.User{Permissions: []string{tc.perm}}))
		w := httptest.NewRecorder()
		authorize(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Cookie") != "" {
				t.Fatal("forwarded session cookie")
			}
			w.WriteHeader(204)
		})).ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s: %d", tc.perm, tc.procedure, w.Code)
		}
	}
}

func TestRoomModuleRequiresSession(t *testing.T) {
	mux := http.NewServeMux()
	interceptor := auth.NewInterceptor(nil, "issuer", "audience", "session")
	New("http://unused.invalid", "test-token", interceptor).Mount(mux)
	for _, path := range []string{api.RoomServiceRoomFetchProcedure, api.RoomServiceRoomTypeFetchProcedure, api.RoomServiceRoomArchiveProcedure, api.RoomServiceSiteArchiveProcedure} {
		r := httptest.NewRequest(http.MethodPost, path, nil)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s without a session: %d", path, w.Code)
		}
	}
}
