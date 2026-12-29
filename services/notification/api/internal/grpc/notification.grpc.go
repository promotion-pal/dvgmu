package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"

	"connectrpc.com/connect"

	"dvgmu/notification/internal/service"
	"dvgmu/notification/internal/utils"
	"fesmu/contract/notification/enum"
	servicepb "fesmu/contract/notification/service"
	"fesmu/contract/notification/service/serviceconnect"
)

type NotificationHandler struct {
	serviceconnect.UnimplementedNotificationServiceHandler

	log         *slog.Logger
	service     *service.NotificationService
	directEmail interface {
		SendDirectEmail(context.Context, string, string, string, bool) error
	}
	internalToken string
}

func NotificationNewController(notificationService *service.NotificationService, log *slog.Logger, directEmail interface {
	SendDirectEmail(context.Context, string, string, string, bool) error
}, internalToken string) *NotificationHandler {
	return &NotificationHandler{
		log: log, service: notificationService, directEmail: directEmail, internalToken: internalToken,
	}
}

func (h *NotificationHandler) SetDirectEmailSender(sender interface {
	SendDirectEmail(context.Context, string, string, string, bool) error
}) {
	h.directEmail = sender
}

func (h *NotificationHandler) NotificationSend(ctx context.Context, req *connect.Request[servicepb.NotificationSendRequest]) (*connect.Response[servicepb.NotificationSendResponse], error) {
	m := req.Msg.GetMessage()

	channel, ok := channelFromProto(m.GetChannel())
	if !ok {
		return connect.NewResponse(&servicepb.NotificationSendResponse{
			Success: false,
			Message: "unsupported notification channel",
		}), nil
	}

	var err error
	if h.directEmail != nil {
		token := req.Header().Get("X-Internal-Service-Token")
		if h.internalToken == "" || len(token) != len(h.internalToken) || subtle.ConstantTimeCompare([]byte(token), []byte(h.internalToken)) != 1 {
			return connect.NewResponse(&servicepb.NotificationSendResponse{Success: false, Message: "internal authorization required"}), nil
		}
		if channel != utils.ChannelEmail {
			return connect.NewResponse(&servicepb.NotificationSendResponse{Success: false, Message: "unsupported notification channel"}), nil
		}
		err = h.directEmail.SendDirectEmail(ctx, m.GetRecipient(), m.GetSubject(), m.GetBody(), m.GetIsHtml())
	} else {
		err = h.service.Send(ctx, utils.Message{
			Channel: channel, Recipient: m.GetRecipient(), Subject: m.GetSubject(), Body: m.GetBody(), HTML: m.GetIsHtml(),
		})
	}
	if err != nil {
		h.log.Error("notification send failed", "channel", channel, "recipient", m.GetRecipient(), "error", err.Error())
		return connect.NewResponse(&servicepb.NotificationSendResponse{
			Success: false,
			Message: userMessage(err),
		}), nil
	}

	return connect.NewResponse(&servicepb.NotificationSendResponse{Success: true}), nil
}

func channelFromProto(c enum.NotificationChannel) (utils.Channel, bool) {
	switch c {
	case enum.NotificationChannel_NOTIFICATION_CHANNEL_EMAIL:
		return utils.ChannelEmail, true
	default:
		return "", false
	}
}

func userMessage(err error) string {
	switch {
	case errors.Is(err, service.ErrRecipientRequired),
		errors.Is(err, service.ErrBodyRequired),
		errors.Is(err, utils.ErrInvalidRecipient),
		errors.Is(err, utils.ErrChannelNotConfigured):
		return err.Error()
	default:
		return "failed to send notification"
	}
}
