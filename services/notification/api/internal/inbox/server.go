package inbox

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata"

	"connectrpc.com/connect"
	"dvgmu/notification/internal/utils"
	pb "fesmu/contract/notification/service"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Server struct {
	email      utils.Sender
	bot        *maxBot
	portal     string
	limit      int
	DB         *sql.DB
	Reader     string
	Publishers map[string]string
}

func (s *Server) Mount(mux *http.ServeMux) {
	mux.Handle(settingsPath, connect.NewUnaryHandler(settingsPath, s.settings, connect.WithReadMaxBytes(4096)))
	if s.bot != nil {
		mux.HandleFunc("POST /hooks/max", s.webhook)
	}
	mux.Handle(rpc.NewInboxServiceHandler(s))
	mux.Handle(rpc.NewInboxPublisherServiceHandler(s))
}

func (s *Server) SendDirectEmail(ctx context.Context, recipient, subject, body string, isHTML bool) error {
	if s.email == nil {
		return utils.ErrChannelNotConfigured
	}
	return s.email.Send(ctx, utils.Message{
		Channel: utils.ChannelEmail, Recipient: recipient, Subject: subject, Body: body, HTML: isHTML,
	})
}

var campus, _ = time.LoadLocation("Asia/Vladivostok")
var uuid = regexp.MustCompile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
var taskNumber = regexp.MustCompile(`^[A-Za-z0-9/-]{1,64}$`)
var period = regexp.MustCompile("^[0-9]{4}-(0[1-9]|1[012])$")

func invalid() error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New("проверьте параметры уведомления"))
}

func denied() error {
	return connect.NewError(connect.CodePermissionDenied, errors.New("доступ запрещён"))
}

func authenticated(h http.Header, token string) bool {
	return token != "" && subtle.ConstantTimeCompare([]byte(h.Get("Authorization")), []byte("Bearer "+token)) == 1
}

func (s *Server) account(h http.Header) (string, error) {
	id := h.Get("X-Inbox-User")
	if !authenticated(h, s.Reader) || !uuid.MatchString(id) {
		return "", denied()
	}
	return id, nil
}

func content(m *pb.PublishRequest) (string, string) {
	switch m.Kind {
	case pb.InboxKind_INBOX_KIND_TASK_REVIEW:
		return "tasks", "Результат заявки ожидает вашей проверки"
	case pb.InboxKind_INBOX_KIND_TASK_DUE:
		return "tasks", "Приближается срок исполнения заявки"
	case pb.InboxKind_INBOX_KIND_TASK_OVERDUE:
		return "tasks", "Срок исполнения заявки истёк"
	case pb.InboxKind_INBOX_KIND_TASK_REGISTERED:
		return "tasks", "Заявка зарегистрирована"
	case pb.InboxKind_INBOX_KIND_TASK_DELEGATED:
		return "tasks", "По вашей заявке назначен исполнитель"
	case pb.InboxKind_INBOX_KIND_TASK_ANSWERED:
		return "tasks", "Заявитель ответил на уточнение"
	case pb.InboxKind_INBOX_KIND_TASK_AUTO_CLOSED:
		return "tasks", "Заявка закрыта автоматически после окончания срока проверки"
	case pb.InboxKind_INBOX_KIND_TASK_DISPUTED:
		return "tasks", "Заявитель сообщил, что проблема не решена"
	case pb.InboxKind_INBOX_KIND_TASK_RETURNED:
		return "tasks", "Заявитель вернул результат на доработку"
	case pb.InboxKind_INBOX_KIND_CERTIFICATE_REFUSED:
		return "certificates", "В выдаче справки отказано. Причина доступна в личном кабинете"
	case pb.InboxKind_INBOX_KIND_HALL_PENDING:
		return "halls", "Новая заявка на бронирование помещения"
	case pb.InboxKind_INBOX_KIND_HALL_APPROVED:
		return "halls", "Бронирование помещения подтверждено"
	case pb.InboxKind_INBOX_KIND_HALL_REJECTED:
		return "halls", "Заявка на бронирование помещения отклонена"
	case pb.InboxKind_INBOX_KIND_HALL_CANCELLED:
		return "halls", "Бронирование помещения отменено сотрудником"
	case pb.InboxKind_INBOX_KIND_HALL_WITHDRAWN:
		return "halls", "Заявитель отменил бронирование помещения"
	case pb.InboxKind_INBOX_KIND_HALL_CONFLICT:
		return "halls", "Бронирование пересекается с занятием. Требуется ваше решение"
	case pb.InboxKind_INBOX_KIND_CERTIFICATE_READY:
		return "certificates", "Справка готова к выдаче"
	case pb.InboxKind_INBOX_KIND_CERTIFICATE_REMINDER:
		return "certificates", "Бумажная справка готова к выдаче. Если вы уже её получили, подтвердите получение в личном кабинете"
	case pb.InboxKind_INBOX_KIND_TASK_ASSIGNED:
		return "tasks", "Вам назначена заявка"
	case pb.InboxKind_INBOX_KIND_TASK_CLARIFICATION:
		return "tasks", "По вашей заявке требуется уточнение"
	case pb.InboxKind_INBOX_KIND_TASK_RESULT:
		return "tasks", "Результат по вашей заявке готов"
	case pb.InboxKind_INBOX_KIND_PAYSLIP_CORRECTED:
		if period.MatchString(m.Period) {
			return "salaria", "Расчётный листок обновлён · " + m.Period
		}
	case pb.InboxKind_INBOX_KIND_SCHEDULE_CHANGE:
		if _, err := time.Parse(time.DateOnly, m.Period); m.Period != "" && err != nil {
			return "", ""
		}
		if len(m.PreviousSlot)+len(m.CurrentSlot) <= 2048 && m.CurrentSlot != "" {
			text := "Изменение расписания. " + m.CurrentSlot
			if m.PreviousSlot != "" {
				text = "Изменение расписания. " + m.PreviousSlot + " → " + m.CurrentSlot
			}
			return "schedula", text
		}
	}
	return "", ""
}

func failed(err error) error {
	slog.Error("inbox database operation failed", "error", err)
	return connect.NewError(connect.CodeUnavailable, errors.New("уведомления временно недоступны"))
}

func (s *Server) Publish(ctx context.Context, req *connect.Request[pb.PublishRequest]) (*connect.Response[pb.PublishResponse], error) {
	m := req.Msg
	source, body := content(m)
	if source == "" || !authenticated(req.Header(), s.Publishers[source]) {
		return nil, denied()
	}
	if !uuid.MatchString(m.RecipientUuid) || strings.TrimSpace(m.EventKey) == "" || len(m.EventKey) > 256 || m.TargetId == "" || len(m.TargetId) > 128 || !m.OccurredAt.IsValid() || source != "salaria" && source != "schedula" && m.Period != "" {
		return nil, invalid()
	}
	if m.ArchiveAt != nil && !m.ArchiveAt.IsValid() {
		return nil, invalid()
	}
	if source == "schedula" && m.ArchiveAt == nil && m.Period != "" {
		// Rolling deployment with an older publisher that only sends the day.
		day, err := time.ParseInLocation(time.DateOnly, m.Period, campus)
		if err != nil {
			return nil, invalid()
		}
		m.ArchiveAt = timestamppb.New(day.AddDate(0, 0, 1))
	}
	if source == "tasks" && m.TaskNumber != "" {
		if !taskNumber.MatchString(m.TaskNumber) {
			return nil, invalid()
		}
		body = "№ " + m.TaskNumber + " · " + body
	}
	if m.ReviewDue != nil {
		if !m.ReviewDue.IsValid() || (m.Kind != pb.InboxKind_INBOX_KIND_TASK_RESULT && m.Kind != pb.InboxKind_INBOX_KIND_TASK_REVIEW) {
			return nil, invalid()
		}
		body += ". Срок проверки до " + m.ReviewDue.AsTime().In(campus).Format("02.01.2006 15:04") + " (Владивосток)"
	}
	id, err := s.publish(ctx, source, body, m)
	if err != nil {
		return nil, failed(err)
	}
	return connect.NewResponse(&pb.PublishResponse{Id: id}), nil
}

func (s *Server) InboxFetch(ctx context.Context, req *connect.Request[pb.InboxFetchRequest]) (*connect.Response[pb.InboxPage], error) {
	user, err := s.account(req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.Archived && req.Msg.UnreadOnly || req.Msg.Limit < 0 || req.Msg.Limit > 100 || req.Msg.BeforeId < 0 {
		return nil, invalid()
	}
	page, err := s.page(ctx, user, req.Msg)
	if err != nil {
		return nil, failed(err)
	}
	return connect.NewResponse(page), nil
}

func (s *Server) count(ctx context.Context, user string) (*connect.Response[pb.UnreadCount], error) {
	out := new(pb.UnreadCount)
	var next sql.NullTime
	var through int64
	if err := s.DB.QueryRowContext(ctx, summarySQL, user).Scan(&through, &out.Unread, &next); err != nil {
		return nil, failed(err)
	}
	out.NextArchiveAt = timestamp(next)
	return connect.NewResponse(out), nil
}

func (s *Server) UnreadFetch(ctx context.Context, req *connect.Request[pb.UnreadRequest]) (*connect.Response[pb.UnreadCount], error) {
	user, err := s.account(req.Header())
	if err != nil {
		return nil, err
	}
	return s.count(ctx, user)
}

func (s *Server) MarkRead(ctx context.Context, req *connect.Request[pb.MarkReadRequest]) (*connect.Response[pb.UnreadCount], error) {
	user, err := s.account(req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.Id <= 0 {
		return nil, invalid()
	}
	result, err := s.DB.ExecContext(ctx, `UPDATE inbox SET read_at=COALESCE(read_at,now()) WHERE recipient=$1 AND id=$2`, user, req.Msg.Id)
	if err != nil {
		return nil, failed(err)
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("уведомление недоступно"))
	}
	return s.count(ctx, user)
}

func (s *Server) MarkAllRead(ctx context.Context, req *connect.Request[pb.MarkAllReadRequest]) (*connect.Response[pb.UnreadCount], error) {
	user, err := s.account(req.Header())
	if err != nil {
		return nil, err
	}
	if req.Msg.ThroughId <= 0 {
		return nil, invalid()
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE inbox SET read_at=now() WHERE recipient=$1 AND id<=$2 AND read_at IS NULL AND `+active+`
 AND EXISTS(SELECT 1 FROM inbox WHERE recipient=$1 AND id=$2)`, user, req.Msg.ThroughId)
	if err != nil {
		return nil, failed(err)
	}
	return s.count(ctx, user)
}
