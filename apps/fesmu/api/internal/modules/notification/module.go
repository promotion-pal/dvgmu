package notification

import (
	"errors"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/proxy"
	api "fesmu/contract/notification/service/serviceconnect"
)

type Module struct {
	url, token string
	auth       *auth.Interceptor
}

func New(url, token string, interceptor *auth.Interceptor) *Module {
	return &Module{strings.TrimSpace(url), strings.TrimSpace(token), interceptor}
}

func (m *Module) Mount(mux *http.ServeMux, _ ...connect.HandlerOption) []string {
	if m.auth == nil || m.token == "" || m.url == "" {
		return nil
	}
	upstream := proxy.NewServicePassthrough(m.url)
	errorWriter := connect.NewErrorWriter()
	forward := m.auth.HTTPMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := auth.UserFromContext(r.Context())
		if !ok || user.UUID == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}

		w.Header().Set("Cache-Control", "private, no-store")
		if expected := r.Header.Values("X-Notification-Account"); len(expected) > 0 && (len(expected) != 1 || expected[0] != user.UUID) {
			_ = errorWriter.Write(w, r, connect.NewError(connect.CodeFailedPrecondition, errors.New("Аккаунт изменился")))
			return
		}

		out := r.Clone(r.Context())
		out.Header = make(http.Header)
		out.Trailer = nil
		for _, key := range []string{
			"Content-Type", "Content-Encoding", "Accept-Encoding",
			"Connect-Protocol-Version", "Connect-Timeout-Ms",
			"Connect-Content-Encoding", "Connect-Accept-Encoding",
		} {
			if value := r.Header.Get(key); value != "" {
				out.Header.Set(key, value)
			}
		}
		out.Header.Set("Authorization", "Bearer "+m.token)
		out.Header.Set("X-Notification-User", user.UUID)
		upstream.ServeHTTP(w, out)
	}))
	for _, procedure := range []string{
		api.NotificationInboxServiceListProcedure,
		api.NotificationInboxServiceGetNoticeProcedure,
		api.NotificationInboxServiceUnreadCountProcedure,
		api.NotificationInboxServiceSetReadProcedure,
		api.NotificationInboxServiceMarkAllReadProcedure,
		api.NotificationInboxServiceAcknowledgeProcedure,
		api.NotificationInboxServiceGetPreferencesProcedure,
		api.NotificationInboxServiceUpdatePreferencesProcedure,
		api.NotificationCampaignServiceGetAccessProcedure,
		api.NotificationCampaignServiceSearchDirectoryProcedure,
		api.NotificationCampaignServiceListGrantsProcedure,
		api.NotificationCampaignServiceSetGrantProcedure,
		api.NotificationCampaignServiceSaveDraftProcedure,
		api.NotificationCampaignServiceListCampaignsProcedure,
		api.NotificationCampaignServiceGetCampaignProcedure,
		api.NotificationCampaignServicePreviewCampaignProcedure,
		api.NotificationCampaignServiceLaunchCampaignProcedure,
		api.NotificationCampaignServiceCancelCampaignProcedure,
		api.NotificationCampaignServiceGetReportProcedure,
	} {
		mux.Handle("POST "+procedure, forward)
	}
	return []string{api.NotificationInboxServiceName, api.NotificationCampaignServiceName}
}
