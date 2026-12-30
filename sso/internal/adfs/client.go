package adfs

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/pem"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"text/template"
	"time"

	"github.com/beevik/etree"
	crewjamsaml "github.com/crewjam/saml"
	dsig "github.com/russellhaering/goxmldsig"

	"dvgmu/sso/internal/config"
)

var ErrInvalidCredentials = errors.New("invalid credentials")

const (
	wsTrustNS   = "http://docs.oasis-open.org/ws-sx/ws-trust/200512"
	issueAction = wsTrustNS + "/RST/Issue"
)

var requestTemplate = template.Must(template.New("request").Parse(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><s:Header><a:Action s:mustUnderstand="1">{{.Action}}</a:Action><a:To s:mustUnderstand="1">{{.To}}</a:To><o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><u:Timestamp u:Id="_0"><u:Created>{{.Created}}</u:Created><u:Expires>{{.Expires}}</u:Expires></u:Timestamp><o:UsernameToken u:Id="{{.TokenID}}"><o:Username>{{.Username}}</o:Username><o:Password>{{.Password}}</o:Password></o:UsernameToken></o:Security></s:Header><s:Body><trust:RequestSecurityToken xmlns:trust="http://docs.oasis-open.org/ws-sx/ws-trust/200512"><wsp:AppliesTo xmlns:wsp="http://schemas.xmlsoap.org/ws/2004/09/policy"><a:EndpointReference><a:Address>{{.RelyingPartyID}}</a:Address></a:EndpointReference></wsp:AppliesTo><trust:KeyType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/Bearer</trust:KeyType><trust:RequestType>http://docs.oasis-open.org/ws-sx/ws-trust/200512/Issue</trust:RequestType><trust:TokenType>urn:oasis:names:tc:SAML:2.0:assertion</trust:TokenType></trust:RequestSecurityToken></s:Body></s:Envelope>`))

type Client struct {
	cfg  config.ADFS
	http *http.Client
	cert *x509.Certificate
}

func NewClient(cfg config.ADFS) (*Client, error) {
	var cert *x509.Certificate
	if strings.TrimSpace(cfg.SigningCertPEM) != "" {
		block, _ := pem.Decode([]byte(cfg.SigningCertPEM))
		if block == nil {
			return nil, errors.New("AD FS token-signing certificate is not valid PEM")
		}
		parsed, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("parse AD FS token-signing certificate: %w", err)
		}
		cert = parsed
	}
	tlsConfig := &tls.Config{
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: cfg.InsecureSkipVerify,
	}
	if strings.TrimSpace(cfg.CACertPEM) != "" {
		roots, err := x509.SystemCertPool()
		if err != nil || roots == nil {
			roots = x509.NewCertPool()
		}
		if !roots.AppendCertsFromPEM([]byte(cfg.CACertPEM)) {
			return nil, errors.New("AD FS CA certificate file contains no valid PEM certificates")
		}
		tlsConfig.RootCAs = roots
	}
	return &Client{
		cfg:  cfg,
		cert: cert,
		http: &http.Client{Timeout: cfg.Timeout, Transport: &http.Transport{
			TLSClientConfig: tlsConfig,
		}},
	}, nil
}

func (c *Client) VerifiesSignature() bool    { return c != nil && c.cert != nil }
func (c *Client) SkipsTLSVerification() bool { return c != nil && c.cfg.InsecureSkipVerify }

func (c *Client) RequestAssertion(ctx context.Context, username, password string) (*crewjamsaml.Assertion, error) {
	if strings.TrimSpace(username) == "" || password == "" {
		return nil, ErrInvalidCredentials
	}
	username = strings.TrimSpace(username)
	if c.cfg.UPNSuffix != "" && !strings.ContainsAny(username, `@\\`) {
		username += "@" + c.cfg.UPNSuffix
	}
	now := time.Now().UTC()
	var body bytes.Buffer
	if err := requestTemplate.Execute(&body, map[string]string{
		"Action": issueAction, "To": c.cfg.WSTrustURL,
		"Created": now.Format("2006-01-02T15:04:05.000Z"),
		"Expires": now.Add(5 * time.Minute).Format("2006-01-02T15:04:05.000Z"),
		"TokenID": "uuid-" + randomHex(16), "Username": xmlEscape(username),
		"Password": xmlEscape(password), "RelyingPartyID": xmlEscape(c.cfg.RelyingPartyID),
	}); err != nil {
		return nil, fmt.Errorf("build AD FS request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.WSTrustURL, &body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", `application/soap+xml; charset=utf-8; action="`+issueAction+`"`)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("AD FS WS-Trust request failed: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("read AD FS response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		assertion, parseErr := c.parseResponse(raw)
		if parseErr != nil {
			return nil, parseErr
		}
		if assertion == nil {
			return nil, fmt.Errorf("AD FS WS-Trust returned HTTP %d", resp.StatusCode)
		}
		return assertion, nil
	}
	return c.parseResponse(raw)
}

func (c *Client) parseResponse(raw []byte) (*crewjamsaml.Assertion, error) {
	doc := etree.NewDocument()
	if err := doc.ReadFromBytes(raw); err != nil {
		return nil, fmt.Errorf("parse AD FS SOAP response: %w", err)
	}
	if fault := doc.FindElement("//*[local-name()='Fault']"); fault != nil {
		reason := strings.TrimSpace(textOf(fault.FindElement(".//*[local-name()='Text']")))
		code := strings.TrimSpace(textOf(fault.FindElement(".//*[local-name()='Subcode']/*[local-name()='Value']")))
		if strings.Contains(strings.ToLower(code+" "+reason), "authentication") || strings.Contains(strings.ToLower(reason), "incorrect") {
			return nil, ErrInvalidCredentials
		}
		return nil, fmt.Errorf("AD FS WS-Trust fault (%s)", code)
	}
	assertionEl := doc.FindElement("//*[local-name()='RequestedSecurityToken']/*[local-name()='Assertion']")
	if assertionEl == nil {
		return nil, errors.New("AD FS response contains no SAML assertion")
	}
	assertionEl = withInheritedNamespaces(assertionEl)
	if c.cert != nil {
		store := &dsig.MemoryX509CertificateStore{Roots: []*x509.Certificate{c.cert}}
		validation := dsig.NewDefaultValidationContext(store)
		validation.IdAttribute = "ID"
		if _, err := validation.Validate(assertionEl); err != nil {
			return nil, fmt.Errorf("AD FS assertion signature validation failed: %w", err)
		}
	}
	fragment := etree.NewDocument()
	fragment.SetRoot(assertionEl)
	xmlBytes, err := fragment.WriteToBytes()
	if err != nil {
		return nil, err
	}
	var assertion crewjamsaml.Assertion
	if err := xml.Unmarshal(xmlBytes, &assertion); err != nil {
		return nil, fmt.Errorf("decode AD FS assertion: %w", err)
	}
	if assertion.Conditions == nil {
		return nil, errors.New("AD FS assertion has no conditions")
	}
	now := time.Now().UTC()
	if !assertion.Conditions.NotBefore.IsZero() && now.Add(30*time.Second).Before(assertion.Conditions.NotBefore) {
		return nil, errors.New("AD FS assertion is not active yet")
	}
	if assertion.Conditions.NotOnOrAfter.IsZero() || !now.Before(assertion.Conditions.NotOnOrAfter) {
		return nil, errors.New("AD FS assertion is expired")
	}
	validAudience := false
	for _, restriction := range assertion.Conditions.AudienceRestrictions {
		if strings.TrimSpace(restriction.Audience.Value) == c.cfg.RelyingPartyID {
			validAudience = true
		}
	}
	if !validAudience {
		return nil, errors.New("AD FS assertion audience does not match the configured relying party")
	}
	return &assertion, nil
}

func withInheritedNamespaces(el *etree.Element) *etree.Element {
	clone := el.Copy()
	seen := make(map[string]bool)
	for _, a := range clone.Attr {
		if a.Space == "xmlns" || (a.Space == "" && a.Key == "xmlns") {
			seen[a.FullKey()] = true
		}
	}
	for p := el.Parent(); p != nil; p = p.Parent() {
		for _, a := range p.Attr {
			if (a.Space == "xmlns" || (a.Space == "" && a.Key == "xmlns")) && !seen[a.FullKey()] {
				clone.Attr = append(clone.Attr, a)
				seen[a.FullKey()] = true
			}
		}
	}
	return clone
}

func textOf(el *etree.Element) string {
	if el == nil {
		return ""
	}
	return el.Text()
}

func xmlEscape(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}
