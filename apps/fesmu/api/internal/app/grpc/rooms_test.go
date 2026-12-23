package grpc

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/facilities"
	roomapi "fesmu/contract/facilities/service/serviceconnect"
	service "fesmu/contract/fesmu/service/v1/servicev1connect"
)

func TestRoomRoutes(t *testing.T) {
	interceptor := auth.NewInterceptor(nil, "issuer", "audience", "session")
	app := New(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		"", "", "", "", "", "", interceptor, nil, 0,
		facilities.New("http://unused.invalid", "test", interceptor).WithRoomLinks(nil))
	check := func(path string, want int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		app.httpServer.Handler.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Errorf("%s: got %d, want %d", path, rec.Code, want)
		}
	}
	for _, action := range []string{"Fetch", "Create", "ByID", "Update", "Delete"} {
		check("/contract.service.v1.InfrastructureService/Infrastructure"+action, http.StatusNotFound)
	}
	check(roomapi.RoomServiceRoomFetchProcedure, http.StatusUnauthorized)
	check(service.RoomLinkServiceRoomLinkByIDProcedure, http.StatusUnauthorized)
	check(service.InventoryServiceInventoryRoomFetchProcedure, http.StatusUnauthorized)
}
