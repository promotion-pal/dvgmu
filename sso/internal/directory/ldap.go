package directory

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"

	"github.com/go-ldap/ldap/v3"

	"dvgmu/sso/internal/config"
)

type UPNResolver interface {
	UPNByLogin(context.Context, string) (string, error)
}

type LDAP struct{ cfg config.Directory }

func NewLDAP(cfg config.Directory) *LDAP { return &LDAP{cfg: cfg} }

func (c *LDAP) UPNByLogin(ctx context.Context, login string) (string, error) {
	login = strings.TrimSpace(login)
	if i := strings.LastIndex(login, `\`); i >= 0 {
		login = login[i+1:]
	}
	if i := strings.IndexByte(login, '@'); i >= 0 {
		login = login[:i]
	}
	if login == "" {
		return "", errors.New("empty account name")
	}

	u, err := url.Parse(c.cfg.URL)
	if err != nil {
		return "", fmt.Errorf("parse LDAP URL: %w", err)
	}
	if u.Scheme != "ldap" && u.Scheme != "ldaps" {
		return "", errors.New("LDAP URL must use ldap or ldaps")
	}

	dialer := &net.Dialer{Timeout: c.cfg.Timeout}
	conn, err := ldap.DialURL(c.cfg.URL,
		ldap.DialWithDialer(dialer),
		ldap.DialWithTLSConfig(&tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: c.cfg.InsecureSkipVerify}),
	)
	if err != nil {
		return "", fmt.Errorf("connect to directory: %w", err)
	}
	defer conn.Close()
	conn.SetTimeout(c.cfg.Timeout)
	if u.Scheme == "ldap" && c.cfg.StartTLS {
		if err := conn.StartTLS(&tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: c.cfg.InsecureSkipVerify}); err != nil {
			return "", fmt.Errorf("start LDAP TLS: %w", err)
		}
	}
	if err := conn.Bind(c.cfg.BindDN, c.cfg.BindPassword); err != nil {
		return "", fmt.Errorf("bind to directory: %w", err)
	}
	filter := strings.ReplaceAll(c.cfg.UserFilter, "%s", ldap.EscapeFilter(login))
	search := ldap.NewSearchRequest(c.cfg.BaseDN, ldap.ScopeWholeSubtree, ldap.NeverDerefAliases, 2, 0, false, filter, []string{"userPrincipalName"}, nil)
	if err := ctx.Err(); err != nil {
		return "", err
	}
	result, err := conn.Search(search)
	if err != nil {
		return "", fmt.Errorf("search account in directory: %w", err)
	}
	if len(result.Entries) != 1 {
		return "", fmt.Errorf("directory returned %d matching accounts", len(result.Entries))
	}
	upn := strings.TrimSpace(result.Entries[0].GetAttributeValue("userPrincipalName"))
	if upn == "" {
		return "", errors.New("account has no userPrincipalName in directory")
	}
	return upn, nil
}
