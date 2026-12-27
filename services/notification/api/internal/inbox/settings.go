package inbox

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/mail"
	"strings"

	"connectrpc.com/connect"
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

func validEmail(address string) bool {
	a, err := mail.ParseAddress(address)
	return len(address) <= 254 && err == nil && a.Address == address && !strings.ContainsAny(address, "\r\n")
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
	out := map[string]any{"emailEnabled": s.email != nil, "maxEnabled": s.bot != nil}
	if action != "get" && channel != "email" && channel != "max" {
		return nil, invalid()
	}
	switch action {
	case "get":
	case "start":
		var token, name string
		if channel == "max" {
			if s.bot == nil {
				return nil, invalid()
			}
			name, err = s.bot.username(ctx)
			if err != nil {
				return nil, connect.NewError(connect.CodeUnavailable, errors.New("бот MAX недоступен"))
			}
		}
		token, err = s.startLink(ctx, user, channel, strings.TrimSpace(fields["address"].GetStringValue()))
		if err == nil && channel == "max" {
			out["link"] = "https://max.ru/" + name + "?start=" + token
		}
	case "confirm":
		err = s.confirm(ctx, user, channel, fields["code"].GetStringValue())
	case "disconnect":
		_, err = s.DB.ExecContext(ctx, `WITH removed AS (
 UPDATE notification_link_tokens SET attempts=5 WHERE recipient=$1 AND channel=$2)
 DELETE FROM notification_channels WHERE recipient=$1 AND channel=$2`, user, channel)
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
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось изменить настройки"))
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT channel,address,coalesce(source,''),false FROM notification_channels
 LEFT JOIN notification_preferences USING(recipient,channel) WHERE recipient=$1
 UNION ALL SELECT channel,'','',true FROM notification_link_tokens
 WHERE recipient=$1 AND attempts<5 AND created_at>now()-interval '10 minutes'`, user)
	if err != nil {
		return nil, failed(err)
	}
	defer rows.Close()
	for rows.Next() {
		var ch, address, category string
		var pending bool
		if err := rows.Scan(&ch, &address, &category, &pending); err != nil {
			return nil, failed(err)
		}
		if pending {
			out[ch+"Pending"] = true
			continue
		}
		out[ch] = address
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
	if channel == "email" && (s.email == nil || !s.allowsEmail(address)) || channel == "max" && s.bot == nil {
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
	result, err := s.DB.ExecContext(ctx, `INSERT INTO notification_link_tokens(recipient,channel,digest,address)
 SELECT $1::uuid,$2::text,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM notification_channels WHERE recipient=$1 AND channel=$2)
 ON CONFLICT(recipient,channel) DO UPDATE SET challenge=NULL,digest=$3,address=$4,created_at=now(),attempts=0
 WHERE notification_link_tokens.created_at < now()-interval '1 minute'`, user, channel, hash, addressForToken)
	if err != nil {
		return "", err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return "", connect.NewError(connect.CodeResourceExhausted, errors.New("повторите через минуту"))
	}
	if channel == "email" {
		err = s.sendMail(ctx, address, "Код подтверждения", "Код для подключения уведомлений: "+token+". Действует 10 минут. Никому его не сообщайте.")
	}
	if err != nil {
		_, _ = s.DB.ExecContext(ctx, "UPDATE notification_link_tokens SET attempts=5 WHERE recipient=$1 AND channel=$2 AND digest=$3", user, channel, hash)
	}
	return token, err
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
