package samlidp

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"html/template"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	crewjamsaml "github.com/crewjam/saml"
	"github.com/crewjam/saml/logger"
	dsig "github.com/russellhaering/goxmldsig"

	"dvgmu/sso/internal/adfs"
	"dvgmu/sso/internal/config"
	"dvgmu/sso/internal/directory"
)

const (
	metadataPath        = "/saml/idp/metadata"
	ssoPath             = "/saml/idp/sso"
	attrNameFormatBasic = "urn:oasis:names:tc:SAML:2.0:attrname-format:basic"
)

var loginTemplate = template.Must(template.New("login").Parse(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Вход в Яндекс 360</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f3f5fa;color:#17233c;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.card{width:min(100%,440px);padding:32px;background:#fff;border:1px solid #dce3f0;border-radius:20px;box-shadow:0 12px 40px #17233c12}h1{margin:0 0 8px;font-size:26px}.sub{margin:0 0 24px;color:#65758f}.error{margin:0 0 16px;padding:12px;border-radius:10px;background:#fff0f0;color:#a52a2a}label{display:block;margin:16px 0 6px;font-weight:600}input{width:100%;height:48px;padding:10px 12px;border:1px solid #bdc9dc;border-radius:10px;font:inherit}input:focus{outline:3px solid #223c9a30;border-color:#223c9a}button{width:100%;margin-top:22px;height:50px;border:0;border-radius:10px;background:#172b88;color:white;font:600 16px inherit;cursor:pointer}button:hover{background:#203aa8}</style></head><body><form class="card" method="post" action="{{.Action}}"><h1>Вход в Яндекс 360</h1><p class="sub">Введите доменную учётную запись университета</p>{{if .Error}}<div class="error" role="alert">{{.Error}}</div>{{end}}<label for="username">Логин</label><input id="username" name="username" type="text" autocomplete="username" autocapitalize="none" autofocus required><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" required><input type="hidden" name="SAMLRequest" value="{{.SAMLRequest}}">{{if .RelayState}}<input type="hidden" name="RelayState" value="{{.RelayState}}">{{end}}<button type="submit">Войти</button></form></body></html>`))

type authenticator interface {
	RequestAssertion(context.Context, string, string) (*crewjamsaml.Assertion, error)
}

type IdP struct{ provider *crewjamsaml.IdentityProvider }

func New(cfg config.SAML, auth authenticator, upnResolver directory.UPNResolver) (*IdP, error) {
	if cfg.NameIDFormat == "" {
		cfg.NameIDFormat = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
	}
	if crewjamsaml.MaxIssueDelay < 10*time.Minute {
		crewjamsaml.MaxIssueDelay = 10 * time.Minute
	}
	key, cert, err := parseKeyPair(cfg.CertPEM, cfg.KeyPEM)
	if err != nil {
		return nil, fmt.Errorf("SAML IdP signing keypair: %w", err)
	}
	base, err := url.Parse(cfg.PublicURL)
	if err != nil {
		return nil, fmt.Errorf("parse public URL: %w", err)
	}
	entity, err := url.Parse(cfg.EntityID)
	if err != nil {
		return nil, fmt.Errorf("parse IdP entity ID: %w", err)
	}
	sso := *base
	sso.Path = ssoPath
	sp := newStaticSP(cfg.SPEntityID, cfg.ACSURL)
	provider := &crewjamsaml.IdentityProvider{
		Key: key, Certificate: cert, Logger: logger.DefaultLogger,
		MetadataURL: *entity, SSOURL: sso, ServiceProviderProvider: sp,
		SessionProvider: &sessionProvider{cfg: cfg, auth: auth, upnResolver: upnResolver, action: sso.String()},
		SignatureMethod: dsig.RSASHA256SignatureMethod,
	}
	return &IdP{provider: provider}, nil
}

func (i *IdP) ServeMetadata(w http.ResponseWriter, r *http.Request) { i.provider.ServeMetadata(w, r) }
func (i *IdP) ServeSSO(w http.ResponseWriter, r *http.Request)      { i.provider.ServeSSO(w, r) }

type sessionProvider struct {
	cfg         config.SAML
	auth        authenticator
	upnResolver directory.UPNResolver
	action      string
}
type formData struct{ Action, Error, SAMLRequest, RelayState string }

func (s *sessionProvider) GetSession(w http.ResponseWriter, r *http.Request, req *crewjamsaml.IdpAuthnRequest) *crewjamsaml.Session {
	if r.Method == http.MethodPost && strings.TrimSpace(r.PostFormValue("username")) != "" {
		login := strings.TrimSpace(r.PostFormValue("username"))
		assertion, err := s.auth.RequestAssertion(r.Context(), login, r.PostFormValue("password"))
		if err != nil {
			log.Printf("SAML login: AD FS WS-Trust request failed: %v", err)
			message := "Сервис проверки учётной записи временно недоступен. Попробуйте позже."
			if errors.Is(err, adfs.ErrInvalidCredentials) {
				message = "Неверный логин или пароль"
			}
			s.render(w, req, message, http.StatusUnauthorized)
			return nil
		}
		attrs := readAttributes(assertion, s.cfg)
		if attrs.email == "" {
			s.render(w, req, "В AD не настроен email, необходимый для входа в Яндекс 360. Обратитесь к администратору.", http.StatusUnauthorized)
			return nil
		}
		nameID := attrs.email
		nameIDFormat := s.cfg.NameIDFormat
		if s.cfg.NameIDSource == "upn" {
			upn, err := s.upnResolver.UPNByLogin(r.Context(), login)
			if err != nil {
				log.Printf("SAML login: cannot resolve account UPN in directory: %v", err)
				s.render(w, req, "Не удалось определить доменную учётную запись в каталоге. Обратитесь к администратору.", http.StatusUnauthorized)
				return nil
			}
			nameID = upn
		}
		now := crewjamsaml.TimeNow()
		return &crewjamsaml.Session{
			ID: randomID(), CreateTime: now, ExpireTime: now.Add(5 * time.Minute), Index: randomID(),
			NameID: nameID, NameIDFormat: nameIDFormat,
			CustomAttributes: []crewjamsaml.Attribute{
				attribute("User.EmailAddress", attrs.email),
				attribute("User.Firstname", attrs.given),
				attribute("User.Surname", attrs.surname),
			},
		}
	}
	s.render(w, req, "", http.StatusOK)
	return nil
}

type attributes struct{ email, given, surname string }

func readAttributes(a *crewjamsaml.Assertion, cfg config.SAML) attributes {
	var out attributes
	for _, statement := range a.AttributeStatements {
		for _, attr := range statement.Attributes {
			value := ""
			if len(attr.Values) != 0 {
				value = strings.TrimSpace(attr.Values[0].Value)
			}
			if value == "" {
				continue
			}
			switch {
			case out.email == "" && claimMatch(attr, cfg.EmailClaims):
				out.email = strings.ToLower(value)
			case out.given == "" && claimMatch(attr, cfg.GivenClaims):
				out.given = value
			case out.surname == "" && claimMatch(attr, cfg.SurClaims):
				out.surname = value
			}
		}
	}
	return out
}

func claimMatch(attr crewjamsaml.Attribute, names []string) bool {
	for _, name := range names {
		if attr.Name == name || attr.FriendlyName == name {
			return true
		}
	}
	return false
}

func attribute(name, value string) crewjamsaml.Attribute {
	return crewjamsaml.Attribute{Name: name, NameFormat: attrNameFormatBasic, Values: []crewjamsaml.AttributeValue{{Type: "xs:string", Value: value}}}
}

func (s *sessionProvider) render(w http.ResponseWriter, req *crewjamsaml.IdpAuthnRequest, message string, status int) {
	data := formData{Action: s.action, Error: message}
	if req != nil {
		data.SAMLRequest = base64.StdEncoding.EncodeToString(req.RequestBuffer)
		data.RelayState = req.RelayState
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = loginTemplate.Execute(w, data)
}

type staticSP struct {
	entityID string
	metadata *crewjamsaml.EntityDescriptor
}

func newStaticSP(entityID, acs string) *staticSP {
	isDefault := true
	return &staticSP{entityID: entityID, metadata: &crewjamsaml.EntityDescriptor{
		EntityID: entityID,
		SPSSODescriptors: []crewjamsaml.SPSSODescriptor{{
			SSODescriptor:             crewjamsaml.SSODescriptor{RoleDescriptor: crewjamsaml.RoleDescriptor{ProtocolSupportEnumeration: "urn:oasis:names:tc:SAML:2.0:protocol"}},
			WantAssertionsSigned:      &isDefault,
			AssertionConsumerServices: []crewjamsaml.IndexedEndpoint{{Binding: crewjamsaml.HTTPPostBinding, Location: acs, Index: 1, IsDefault: &isDefault}},
		}},
	}}
}

func (p *staticSP) GetServiceProvider(_ *http.Request, id string) (*crewjamsaml.EntityDescriptor, error) {
	if id != p.entityID {
		return nil, errors.New("unknown SAML service provider")
	}
	return p.metadata, nil
}

func parseKeyPair(certPEM, keyPEM string) (crypto.Signer, *x509.Certificate, error) {
	certBlock, _ := pem.Decode([]byte(certPEM))
	if certBlock == nil {
		return nil, nil, errors.New("invalid IdP certificate PEM")
	}
	cert, err := x509.ParseCertificate(certBlock.Bytes)
	if err != nil {
		return nil, nil, err
	}
	keyBlock, _ := pem.Decode([]byte(keyPEM))
	if keyBlock == nil {
		return nil, nil, errors.New("invalid IdP private key PEM")
	}
	if key, err := x509.ParsePKCS1PrivateKey(keyBlock.Bytes); err == nil {
		if err := matchingKey(cert, &key.PublicKey); err != nil {
			return nil, nil, err
		}
		return key, cert, nil
	}
	parsed, err := x509.ParsePKCS8PrivateKey(keyBlock.Bytes)
	if err != nil {
		return nil, nil, err
	}
	key, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, nil, fmt.Errorf("unsupported SAML signing key %T", parsed)
	}
	if err := matchingKey(cert, &key.PublicKey); err != nil {
		return nil, nil, err
	}
	return key, cert, nil
}

func matchingKey(cert *x509.Certificate, publicKey *rsa.PublicKey) error {
	certKey, ok := cert.PublicKey.(*rsa.PublicKey)
	if !ok || certKey.N.Cmp(publicKey.N) != 0 || certKey.E != publicKey.E {
		return errors.New("SAML certificate and private key do not match or are not RSA")
	}
	return nil
}

func randomID() string {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return "id-" + hex.EncodeToString(b)
}
