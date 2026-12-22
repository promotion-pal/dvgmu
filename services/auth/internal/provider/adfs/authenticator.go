package adfs

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

var ErrInvalidCredentials = errors.New("AD FS rejected credentials")

var faultCodePattern = regexp.MustCompile(`\bMSIS[0-9]{4,8}\b`)

type Authenticator interface {
	Authenticate(context.Context, string, string) error
}

type Client struct {
	url            string
	relyingPartyID string
	upnSuffix      string
	http           *http.Client
}

func NewClient(url, relyingPartyID string, timeout time.Duration) (*Client, error) {
	return NewClientWithCA(url, relyingPartyID, timeout, "")
}

func NewClientWithCA(url, relyingPartyID string, timeout time.Duration, caCertFile string) (*Client, error) {
	return NewClientWithTLS(url, relyingPartyID, timeout, caCertFile, false, "")
}

func NewClientWithTLS(url, relyingPartyID string, timeout time.Duration, caCertFile string, skipVerify bool, upnSuffix string) (*Client, error) {
	if strings.TrimSpace(url) == "" || strings.TrimSpace(relyingPartyID) == "" {
		return nil, errors.New("AD FS WS-Trust URL and relying party ID are required")
	}
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if skipVerify {
		transport.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	} else if strings.TrimSpace(caCertFile) != "" {
		caCert, err := os.ReadFile(caCertFile)
		if err != nil {
			return nil, fmt.Errorf("read AD FS CA certificate: %w", err)
		}
		roots, err := x509.SystemCertPool()
		if err != nil {
			return nil, fmt.Errorf("load system certificate pool: %w", err)
		}
		if roots == nil {
			roots = x509.NewCertPool()
		}
		if !roots.AppendCertsFromPEM(caCert) {
			return nil, errors.New("AD FS CA certificate file contains no valid PEM certificates")
		}
		tlsConfig := &tls.Config{RootCAs: roots}
		if transport.TLSClientConfig != nil {
			tlsConfig = transport.TLSClientConfig.Clone()
			tlsConfig.RootCAs = roots
		}
		transport.TLSClientConfig = tlsConfig
	}
	return &Client{url: url, relyingPartyID: relyingPartyID, upnSuffix: strings.TrimPrefix(strings.TrimSpace(upnSuffix), "@"), http: &http.Client{Timeout: timeout, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

func (c *Client) Authenticate(ctx context.Context, login, password string) error {
	if strings.TrimSpace(login) == "" || password == "" {
		return ErrInvalidCredentials
	}
	// MDM uses the corporate email, while AD FS accepts the domain UPN.
	login = strings.TrimSpace(login)
	localPart, domain, ok := strings.Cut(login, "@")
	if c.upnSuffix != "" && ok && strings.EqualFold(domain, "fesmu.ru") {
		login = localPart + "@" + c.upnSuffix
	}
	const action = "http://docs.oasis-open.org/ws-sx/ws-trust/200512/RST/Issue"
	tokenID, err := newTokenID()
	if err != nil {
		return fmt.Errorf("create AD FS request ID: %w", err)
	}
	now := time.Now().UTC()
	body := fmt.Sprintf(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing" xmlns:trust="http://docs.oasis-open.org/ws-sx/ws-trust/200512" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><s:Header><a:Action s:mustUnderstand="1">%s</a:Action><a:To s:mustUnderstand="1">%s</a:To><o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><u:Timestamp u:Id="_0"><u:Created>%s</u:Created><u:Expires>%s</u:Expires></u:Timestamp><o:UsernameToken u:Id="%s"><o:Username>%s</o:Username><o:Password>%s</o:Password></o:UsernameToken></o:Security></s:Header><s:Body><trust:RequestSecurityToken><wsp:AppliesTo xmlns:wsp="http://schemas.xmlsoap.org/ws/2004/09/policy"><a:EndpointReference><a:Address>%s</a:Address></a:EndpointReference></wsp:AppliesTo><trust:KeyType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/Bearer</trust:KeyType><trust:RequestType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/Issue</trust:RequestType><trust:TokenType>urn:oasis:names:tc:SAML:2.0:assertion</trust:TokenType></trust:RequestSecurityToken></s:Body></s:Envelope>`, action, xmlText(c.url), now.Format("2006-01-02T15:04:05.000Z"), now.Add(5*time.Minute).Format("2006-01-02T15:04:05.000Z"), tokenID, xmlText(login), xmlText(password), xmlText(c.relyingPartyID))
	bodyReader := strings.NewReader(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bodyReader)
	if err != nil {
		return fmt.Errorf("build AD FS request: %w", err)
	}
	req.Header.Set("Content-Type", fmt.Sprintf(`application/soap+xml; charset=utf-8; action=%q`, action))
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("AD FS request failed: %w", err)
	}
	defer resp.Body.Close()
	response, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("read AD FS response: %w", err)
	}
	if hasXMLLocalName(response, "Fault") {
		fault := strings.ToLower(string(response))
		code := faultCodePattern.FindString(string(response))
		if strings.Contains(fault, "failedauthentication") || strings.Contains(fault, "incorrect") || strings.Contains(fault, "authentication failure") {
			return fmt.Errorf("%w (HTTP %d, code %q)", ErrInvalidCredentials, resp.StatusCode, code)
		}
		return fmt.Errorf("AD FS returned a WS-Trust fault (HTTP %d, code %q)", resp.StatusCode, code)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !hasXMLLocalName(response, "Assertion") {
		return fmt.Errorf("AD FS returned HTTP %d without a security assertion", resp.StatusCode)
	}
	return nil
}

func newTokenID() (string, error) {
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	return "uuid-" + hex.EncodeToString(random[:]), nil
}

type Mock struct{ Password string }

func (m Mock) Authenticate(_ context.Context, login, password string) error {
	if m.Password == "" || strings.TrimSpace(login) == "" || password != m.Password {
		return ErrInvalidCredentials
	}
	return nil
}

func xmlText(value string) string {
	var escaped bytes.Buffer
	_ = xml.EscapeText(&escaped, []byte(value))
	return escaped.String()
}

func hasXMLLocalName(data []byte, name string) bool {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	for {
		token, err := decoder.Token()
		if err != nil {
			return false
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Local == name {
			return true
		}
	}
}
