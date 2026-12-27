package utils

import (
	"bytes"
	"context"
	"crypto/tls"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

const smtpTimeout = 30 * time.Second

type EmailProvider struct {
	Username, Name, Mode string
	host          string
	port          string
	from          string
	password      string
	tlsSkipVerify bool
}

func NewEmailProvider(host, port, from, password string, tlsSkipVerify bool) *EmailProvider {
	return &EmailProvider{
		host:          host,
		port:          port,
		from:          from,
		password:      password,
		tlsSkipVerify: tlsSkipVerify,
	}
}

func (p *EmailProvider) Send(ctx context.Context, msg Message) error {
	rcpt, err := mail.ParseAddress(msg.Recipient)
	if err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidRecipient, msg.Recipient)
	}

	contentType := "text/plain"
	if msg.HTML {
		contentType = "text/html"
	}

	var encoded bytes.Buffer
	writer := quotedprintable.NewWriter(&encoded)
	if _, err := writer.Write([]byte(msg.Body)); err != nil {
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}
	from := (&mail.Address{Name: p.Name, Address: p.from}).String()
	raw := fmt.Sprintf("From: %s\r\n"+
		"To: %s\r\n"+
		"Subject: %s\r\n"+
		"MIME-Version: 1.0\r\n"+
		"Content-Transfer-Encoding: quoted-printable\r\n"+
		"Content-Type: %s; charset=UTF-8\r\n"+
		"\r\n"+
		"%s\r\n",
		from, rcpt.Address, mime.QEncoding.Encode("utf-8", stripCRLF(msg.Subject)), contentType, encoded.String())

	if err := p.deliver(ctx, rcpt.Address, []byte(raw)); err != nil {
		return fmt.Errorf("%w: %w", ErrSendEmail, err)
	}

	return nil
}

func (p *EmailProvider) deliver(ctx context.Context, to string, raw []byte) error {
	dialer := net.Dialer{Timeout: smtpTimeout}
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(p.host, p.port))
	if err != nil {
		return err
	}
	_ = conn.SetDeadline(time.Now().Add(smtpTimeout))

	tlsConfig := &tls.Config{ServerName: p.host, MinVersion: tls.VersionTLS12, InsecureSkipVerify: p.tlsSkipVerify}
	if p.Mode == "tls" {
		conn = tls.Client(conn, tlsConfig)
	}
	c, err := smtp.NewClient(conn, p.host)
	if err != nil {
		_ = conn.Close()
		return err
	}
	defer c.Close()

	if p.Mode != "tls" {
		if ok, _ := c.Extension("STARTTLS"); ok {
			if err := c.StartTLS(tlsConfig); err != nil {
				return err
			}
		} else if p.Mode != "local" {
			return fmt.Errorf("SMTP requires STARTTLS")
		}
	}
	if p.password != "" {
		username := p.Username
		if username == "" {
			username = p.from
		}
		if err := c.Auth(smtp.PlainAuth("", username, p.password, p.host)); err != nil {
			return err
		}
	}

	if err := c.Mail(p.from); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}

	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(raw); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}

	_ = c.Quit() // DATA was already accepted.
	return nil
}

func stripCRLF(s string) string {
	return strings.NewReplacer("\r", " ", "\n", " ").Replace(s)
}
