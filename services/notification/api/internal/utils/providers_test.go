package utils

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/textproto"
	"strings"
	"testing"
	"time"
)

func smtpSession(t *testing.T, ctx context.Context, msg Message) (*textproto.Conn, <-chan error) {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	deadline := time.Now().Add(5 * time.Second)
	if err := listener.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	host, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	p := NewEmailProvider(host, port, "sender@example.invalid", "", false)
	p.Mode = "local"
	msg.Recipient = "student@example.invalid"
	done := make(chan error, 1)
	go func() { done <- p.Send(ctx, msg) }()
	conn, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	return textproto.NewConn(conn), done
}

func TestSMTPCancelBeforeGreeting(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	conn, done := smtpSession(t, ctx, Message{Body: "test"})
	cancel()
	if cmd, err := conn.ReadLine(); err != io.EOF {
		t.Fatalf("expected disconnect before greeting, got %q, %v", cmd, err)
	}
	if err := <-done; !errors.Is(err, ErrSendEmail) {
		t.Fatalf("cancelled send: %v", err)
	}
}

func TestSMTPDelivery(t *testing.T) {
	for _, tt := range []struct {
		name, body, contentType, reply string
	}{
		{"EOF on QUIT", "Заявка принята\n.\nГотово", "text/plain", "250 queued"},
		{"long HTML", "<table>" + strings.Repeat("<tr><td>Заявка</td></tr>", 80) + "</table>", "text/html", "250 queued"},
		{"DATA rejected", "test", "text/plain", "451 try again"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			conn, done := smtpSession(t, t.Context(), Message{Body: tt.body, HTML: tt.contentType == "text/html"})
			for _, step := range [][2]string{
				{"220 smtp.invalid", "EHLO "},
				{"250 smtp.invalid", "MAIL FROM:<sender@example.invalid>"},
				{"250 OK", "RCPT TO:<student@example.invalid>"},
				{"250 OK", "DATA"},
			} {
				if err := conn.PrintfLine("%s", step[0]); err != nil {
					t.Fatal(err)
				}
				if cmd, err := conn.ReadLine(); err != nil || !strings.HasPrefix(cmd, step[1]) {
					t.Fatalf("expected %q, got %q, %v", step[1], cmd, err)
				}
			}
			if err := conn.PrintfLine("354 send message"); err != nil {
				t.Fatal(err)
			}
			raw, err := conn.ReadDotBytes()
			if err != nil {
				t.Fatal(err)
			}
			for _, line := range bytes.Split(raw, []byte("\n")) {
				if len(line) > 998 || bytes.IndexFunc(line, func(r rune) bool { return r > 127 }) >= 0 {
					t.Fatalf("invalid SMTP line: %q", line)
				}
			}
			msg, err := mail.ReadMessage(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			if msg.Header.Get("Content-Type") != tt.contentType+"; charset=UTF-8" || msg.Header.Get("Content-Transfer-Encoding") != "quoted-printable" {
				t.Fatal(msg.Header)
			}
			body, err := io.ReadAll(quotedprintable.NewReader(msg.Body))
			if err != nil || string(body) != tt.body+"\n" {
				t.Fatalf("decoded body: %q, %v", body, err)
			}
			if err := conn.PrintfLine("%s", tt.reply); err != nil {
				t.Fatal(err)
			}
			if strings.HasPrefix(tt.reply, "451") {
				if err := <-done; !errors.Is(err, ErrSendEmail) {
					t.Fatalf("expected failure after DATA, got %v", err)
				}
				return
			}
			if cmd, err := conn.ReadLine(); err != nil || cmd != "QUIT" {
				t.Fatalf("expected QUIT, got %q, %v", cmd, err)
			}
			conn.Close()
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		})
	}
}
