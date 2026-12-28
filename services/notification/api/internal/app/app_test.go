package app

import (
	"errors"
	"log/slog"
	"testing"

	"dvgmu/notification/internal/config"
	"dvgmu/notification/internal/utils"
)

func TestSMTPRegistration(t *testing.T) {
	cfg := &config.Config{SMTP: config.SMTPConfig{Host: "127.0.0.1", Port: "0"}}
	msg := utils.Message{Channel: utils.ChannelEmail, Recipient: "student@example.invalid", Body: "test"}
	for _, from := range []string{"", " ", "invalid", "a@example.invalid,b@example.invalid", "a@example.invalid\r\nBcc: other@example.invalid"} {
		cfg.SMTP.From = from
		err := newManager(slog.Default(), cfg).Send(t.Context(), msg)
		if !errors.Is(err, utils.ErrChannelNotConfigured) {
			t.Fatalf("SMTP_FROM %q: %v", from, err)
		}
	}
	cfg.SMTP.From = "sender@example.invalid"
	msg.Recipient = "invalid"
	if err := newManager(slog.Default(), cfg).Send(t.Context(), msg); !errors.Is(err, utils.ErrInvalidRecipient) {
		t.Fatalf("standalone SMTP not registered: %v", err)
	}
	cfg.DSN = "test"
	if err := newManager(slog.Default(), cfg).Send(t.Context(), msg); !errors.Is(err, utils.ErrChannelNotConfigured) {
		t.Fatalf("standalone SMTP available with inbox: %v", err)
	}
}
