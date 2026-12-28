package inbox

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"net"
	"net/textproto"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/notification/internal/utils"
	rpc "fesmu/contract/notification/service/serviceconnect"
	"google.golang.org/protobuf/types/known/structpb"
)

const settingsPath = "/" + rpc.InboxServiceName + "/ChannelSettings"

var sources = map[string]bool{"tasks": true, "certificates": true, "schedula": true, "halls": true, "salaria": true}

func (s *Server) digest(value string) []byte {
	mac := hmac.New(sha256.New, []byte(s.Reader))
	mac.Write([]byte(value))
	return mac.Sum(nil)
}

func (s *Server) settings(ctx context.Context, req *connect.Request[structpb.Struct]) (*connect.Response[structpb.Struct], error) {
	user, err := s.account(req.Header())
	if err != nil {
		return nil, err
	}
	fields := req.Msg.Fields
	action := fields["action"].GetStringValue()
	channel := fields["channel"].GetStringValue()
	source := fields["source"].GetStringValue()
	out := map[string]any{"emailEnabled": s.email != nil, "maxConfigured": s.bot != nil, "maxEnabled": s.bot != nil && s.bot.ready.Load()}
	if action != "get" && channel != "email" && channel != "max" {
		return nil, invalid()
	}
	switch action {
	case "get":
	case "start":
		slog.Info("ChannelSettings link requested", "email", channel == "email")
		var link string
		link, err = s.startLink(ctx, user, channel, strings.TrimSpace(fields["address"].GetStringValue()))
		if err == nil && channel == "max" {
			out["link"] = link
		}
	case "confirm":
		err = s.confirm(ctx, user, channel, fields["code"].GetStringValue())
	case "cancel", "disconnect":
		query := `UPDATE notification_link_tokens SET attempts=5 WHERE recipient=$1 AND channel=$2
 AND extract(epoch FROM created_at)::text=$3 AND attempts<5 AND created_at>now()-interval '10 minutes'`
		if action == "disconnect" {
			query = `DELETE FROM notification_channels WHERE recipient=$1 AND channel=$2 AND extract(epoch FROM verified_at)::text=$3`
		}
		var result sql.Result
		result, err = s.DB.ExecContext(ctx, query, user, channel, fields["version"].GetStringValue())
		if err == nil {
			var n int64
			n, err = result.RowsAffected()
			if n == 0 {
				out["stale"] = true
			}
		}
	case "toggle":
		if !sources[source] {
			return nil, invalid()
		}
		query := "DELETE FROM notification_preferences WHERE recipient=$1 AND channel=$2 AND source=$3"
		if fields["enabled"].GetBoolValue() {
			query = "INSERT INTO notification_preferences(recipient,channel,source) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING"
		}
		_, err = s.DB.ExecContext(ctx, query, user, channel, source)
	default:
		return nil, invalid()
	}
	if err != nil {
		var ce *connect.Error
		if errors.As(err, &ce) {
			return nil, ce
		}
		var dbErr interface{ SQLState() string }
		if errors.As(err, &dbErr) {
			slog.Warn("channel settings database error", "sqlstate", dbErr.SQLState())
			if action == "start" && dbErr.SQLState() == "23505" {
				return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("Для этого адреса уже запрошен код. Повторите через 10 минут."))
			}
		}
		slog.Warn("ChannelSettings storage failure", "type", fmt.Sprintf("%T", err))
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("Не удалось сохранить настройки уведомлений."))
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT channel,address,coalesce(source,''),paused_at IS NOT NULL,
 extract(epoch FROM verified_at)::text,0,0 FROM notification_channels
 LEFT JOIN notification_preferences USING(recipient,channel) WHERE recipient=$1
 UNION ALL SELECT channel,'','',false,extract(epoch FROM created_at)::text,
 CASE WHEN attempts<5 THEN ceil(extract(epoch FROM created_at+interval '10 minutes'-now()))::int ELSE 0 END,
 greatest(0,ceil(extract(epoch FROM created_at+interval '1 minute'-now()))::int)
 FROM notification_link_tokens t
 WHERE recipient=$1 AND NOT EXISTS (SELECT 1 FROM notification_channels c WHERE c.recipient=t.recipient AND c.channel=t.channel)
 AND (created_at>now()-interval '1 minute' OR (attempts<5 AND created_at>now()-interval '10 minutes'))`, user)
	if err != nil {
		return nil, failed(err)
	}
	defer rows.Close()
	for rows.Next() {
		var ch, address, category, version string
		var paused bool
		var expires, retry int
		if err := rows.Scan(&ch, &address, &category, &paused, &version, &expires, &retry); err != nil {
			return nil, failed(err)
		}
		if retry > 0 {
			out[ch+"RetryIn"] = retry
		}
		if expires == 0 && address == "" {
			continue
		}
		out[ch+"Version"] = version
		if expires > 0 {
			out[ch+"Pending"] = true
			out[ch+"ExpiresIn"] = expires
			continue
		}
		out[ch] = address
		if paused {
			out[ch+"Paused"] = true
		}
		if category != "" {
			out[ch+"_"+category] = true
		}
	}
	if err := rows.Err(); err != nil {
		return nil, failed(err)
	}
	result, err := structpb.NewStruct(out)
	if err != nil {
		return nil, failed(err)
	}
	return connect.NewResponse(result), nil
}

func (s *Server) startLink(ctx context.Context, user, channel, address string) (string, error) {
	if channel == "max" && (s.bot == nil || !s.bot.ready.Load()) {
		return "", connect.NewError(connect.CodeFailedPrecondition, errors.New("Подключение MAX временно недоступно. Повторите позже."))
	}
	if channel == "email" && (s.email == nil || !utils.ValidEmail(address)) {
		return "", invalid()
	}
	var raw [24]byte
	rand.Read(raw[:])
	token := hex.EncodeToString(raw[:])
	addressForToken := ""
	hash := s.digest(token)
	if channel == "email" {
		n, err := rand.Int(rand.Reader, big.NewInt(1000000))
		if err != nil {
			return "", err
		}
		token = fmt.Sprintf("%06d", n)
		hash = s.digest(user + ":" + token)
		addressForToken = address
	}
	_, err := s.DB.ExecContext(ctx, "DELETE FROM notification_link_tokens WHERE created_at < now()-interval '10 minutes' OR (attempts>=5 AND created_at<now()-interval '1 minute')")
	if err != nil {
		return "", err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `INSERT INTO notification_link_tokens(recipient,channel,digest,address)
 VALUES ($1,$2,$3,$4)
 ON CONFLICT(recipient,channel) DO UPDATE SET challenge=NULL,digest=$3,address=$4,created_at=now(),attempts=0
 WHERE notification_link_tokens.created_at < now()-interval '1 minute'`, user, channel, hash, addressForToken)
	if err != nil {
		return "", err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return "", connect.NewError(connect.CodeResourceExhausted, errors.New("повторите через минуту"))
	}
	// A concurrent confirmation may have deleted the previous token while the insert waited.
	var linked bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM notification_channels WHERE recipient=$1 AND channel=$2)", user, channel).Scan(&linked); err != nil {
		return "", err
	}
	if linked {
		return "", connect.NewError(connect.CodeAlreadyExists, errors.New("аккаунт уже подключён"))
	}
	if channel == "max" {
		name, err := s.bot.username(ctx)
		if err != nil || !s.bot.ready.Load() {
			return "", connect.NewError(connect.CodeFailedPrecondition, errors.New("Бот MAX временно недоступен. Повторите позже."))
		}
		return "https://max.ru/" + name + "?start=" + token, tx.Commit()
	}
	if err = tx.Commit(); err != nil {
		return "", err
	}
	slog.Info("ChannelSettings SMTP started")
	err = s.sendMail(ctx, address, "Код подтверждения", "Код для подключения уведомлений: "+token+". Действует 10 минут. Никому его не сообщайте.")
	if err != nil {
		_, _ = s.DB.ExecContext(ctx, "UPDATE notification_link_tokens SET attempts=5 WHERE recipient=$1 AND channel=$2 AND digest=$3", user, channel, hash)
		return "", mailFailure(err)
	}
	slog.Info("ChannelSettings SMTP accepted")
	return "", nil
}

func (s *Server) confirm(ctx context.Context, user, channel, code string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var address string
	var digest []byte
	err = tx.QueryRowContext(ctx, `UPDATE notification_link_tokens SET attempts=attempts+1
 WHERE recipient=$1 AND channel=$2 AND address<>'' AND created_at>now()-interval '10 minutes' AND attempts<5
 RETURNING address,coalesce(challenge,digest)`, user, channel).Scan(&address, &digest)
	if err == sql.ErrNoRows {
		return invalid()
	}
	if err != nil {
		return err
	}
	if (channel == "email" && !hmac.Equal(digest, s.digest(user+":"+code))) ||
		(channel == "max" && !hmac.Equal(digest, s.digest(address+":"+code))) {
		if err := tx.Commit(); err != nil {
			return err
		}
		return invalid()
	}
	result, err := tx.ExecContext(ctx, `INSERT INTO notification_channels(recipient,channel,address)
 VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, user, channel, address)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return connect.NewError(connect.CodeAlreadyExists, errors.New("аккаунт уже подключён"))
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM notification_link_tokens WHERE recipient=$1 AND channel=$2", user, channel); err != nil {
		return err
	}
	return tx.Commit()
}

// Only expose classified failures. Provider replies can contain mailbox details.
func mailFailure(err error) error {
	var reply *textproto.Error
	var cert *tls.CertificateVerificationError
	var network net.Error
	message := "Не удалось отправить письмо с кодом. Проверьте настройки SMTP."
	status := 0
	switch {
	case errors.As(err, &reply):
		status = reply.Code
		switch status {
		case 530, 534, 535:
			// Match only known reasons. Never log the raw SMTP reply.
			reason := strings.ToLower(reply.Msg)
			switch {
			case strings.Contains(reason, "access rights"), strings.Contains(reason, "access denied"), strings.Contains(reason, "not permitted"):
				message = "SMTP отклонил авторизацию. Сервер запретил доступ к почтовому сервису для этого аккаунта."
			case strings.Contains(reason, "application password"), strings.Contains(reason, "app password"):
				message = "SMTP отклонил авторизацию. Сервер требует пароль приложения."
			case strings.Contains(reason, "invalid user or password"), strings.Contains(reason, "invalid credentials"):
				message = "SMTP отклонил авторизацию. Сервер не принял сочетание логина и пароля."
			case strings.Contains(reason, "blocked"), strings.Contains(reason, "captcha"), strings.Contains(reason, "suspicious"):
				message = "SMTP отклонил авторизацию. Проверьте ограничения входа в аккаунте отправителя."
			default:
				message = fmt.Sprintf("SMTP отклонил авторизацию отправителя (%d). Точная причина неизвестна.", status)
			}
		case 550, 551, 553, 554:
			message = "Почтовый сервер отклонил письмо. Проверьте отправителя и получателя."
		default:
			message = fmt.Sprintf("Почтовый сервер вернул ошибку SMTP %d.", status)
		}
	case errors.As(err, &cert):
		message = "Не удалось проверить сертификат почтового сервера."
	case errors.As(err, &network):
		message = "Не удалось подключиться к почтовому серверу. Проверьте доступность SMTP из Docker."
	case errors.Is(err, utils.ErrInvalidRecipient):
		return invalid()
	}
	slog.Warn("email confirmation failed", "smtp_code", status, "reason", message)
	return connect.NewError(connect.CodeFailedPrecondition, errors.New(message))
}
