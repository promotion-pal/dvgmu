package config

import (
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	ListenAddress string
	SAML          SAML
	ADFS          ADFS
	Directory     Directory
}

type SAML struct {
	PublicURL    string
	EntityID     string
	SPEntityID   string
	ACSURL       string
	CertPEM      string
	KeyPEM       string
	NameIDSource string
	NameIDFormat string
	EmailClaims  []string
	GivenClaims  []string
	SurClaims    []string
}

type Directory struct {
	URL                string
	BindDN             string
	BindPassword       string
	BaseDN             string
	UserFilter         string
	StartTLS           bool
	InsecureSkipVerify bool
	Timeout            time.Duration
}

type ADFS struct {
	WSTrustURL         string
	RelyingPartyID     string
	SigningCertPEM     string
	CACertPEM          string
	InsecureSkipVerify bool
	UPNSuffix          string
	Timeout            time.Duration
}

func Load() (Config, error) {
	var c Config
	var err error
	c.ListenAddress = env("AUTH_IDP_LISTEN", ":4000")
	c.SAML.PublicURL = strings.TrimRight(os.Getenv("AUTH_IDP_PUBLIC_URL"), "/")
	c.SAML.EntityID = env("AUTH_IDP_ENTITY_ID", c.SAML.PublicURL+"/saml/idp/metadata")
	c.SAML.SPEntityID = strings.TrimSpace(os.Getenv("AUTH_IDP_SP_ENTITY_ID"))
	c.SAML.ACSURL = strings.TrimSpace(os.Getenv("AUTH_IDP_SP_ACS_URL"))
	c.SAML.NameIDSource = strings.ToLower(envFirst("AUTH_IDP_NAME_ID_SOURCE", "AUTH_SAML_IDP_NAMEID", "email"))
	c.SAML.NameIDFormat = envFirst("AUTH_IDP_NAME_ID_FORMAT", "AUTH_SAML_IDP_NAME_ID_FORMAT", "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress")
	c.SAML.EmailClaims = splitClaims(env("AUTH_IDP_EMAIL_CLAIMS", "User.EmailAddress,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress,email"))
	c.SAML.GivenClaims = splitClaims(env("AUTH_IDP_GIVEN_NAME_CLAIMS", "User.Firstname,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname,givenname"))
	c.SAML.SurClaims = splitClaims(env("AUTH_IDP_SURNAME_CLAIMS", "User.Surname,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname,surname"))

	c.ADFS.WSTrustURL = strings.TrimSpace(os.Getenv("AUTH_IDP_ADFS_WSTRUST_URL"))
	c.ADFS.RelyingPartyID = strings.TrimSpace(os.Getenv("AUTH_IDP_ADFS_RELYING_PARTY_ID"))
	c.ADFS.UPNSuffix = strings.Trim(strings.TrimSpace(os.Getenv("AUTH_IDP_ADFS_UPN_SUFFIX")), "@")
	c.Directory.URL = strings.TrimSpace(envFirst("AUTH_IDP_LDAP_URL", "AUTH_LDAP_URL", ""))
	c.Directory.BindDN = strings.TrimSpace(envFirst("AUTH_IDP_LDAP_BIND_DN", "AUTH_LDAP_BIND_DN", ""))
	c.Directory.BindPassword = envFirst("AUTH_IDP_LDAP_BIND_PASSWORD", "AUTH_LDAP_BIND_PASSWORD", "")
	c.Directory.BaseDN = strings.TrimSpace(envFirst("AUTH_IDP_LDAP_BASE_DN", "AUTH_LDAP_BASE_DN", ""))
	c.Directory.UserFilter = envFirst("AUTH_IDP_LDAP_USER_FILTER", "AUTH_LDAP_USER_FILTER", "(sAMAccountName=%s)")
	c.Directory.StartTLS, err = boolEnvCompat("AUTH_IDP_LDAP_START_TLS", "AUTH_LDAP_START_TLS", false)
	if err != nil {
		return c, err
	}
	c.Directory.InsecureSkipVerify, err = boolEnvCompat("AUTH_IDP_LDAP_INSECURE_SKIP_VERIFY", "AUTH_LDAP_INSECURE_SKIP_VERIFY", false)
	if err != nil {
		return c, err
	}
	c.Directory.Timeout = 10 * time.Second
	if c.ADFS.CACertPEM, err = readConfiguredOptionalFile("AUTH_IDP_ADFS_CA_CERT_FILE"); err != nil {
		return c, err
	}
	insecureRaw := strings.TrimSpace(os.Getenv("AUTH_IDP_ADFS_INSECURE_SKIP_VERIFY"))
	if insecureRaw == "" {
		insecureRaw = strings.TrimSpace(os.Getenv("AUTH_ADFS_INSECURE_SKIP_VERIFY"))
	}
	if insecureRaw != "" {
		c.ADFS.InsecureSkipVerify, err = strconv.ParseBool(insecureRaw)
		if err != nil {
			return c, fmt.Errorf("AUTH_IDP_ADFS_INSECURE_SKIP_VERIFY must be true or false")
		}
	}
	c.ADFS.Timeout = 10 * time.Second
	if raw := strings.TrimSpace(os.Getenv("AUTH_IDP_ADFS_TIMEOUT")); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil || d < time.Second || d > time.Minute {
			return c, fmt.Errorf("AUTH_IDP_ADFS_TIMEOUT must be between 1s and 1m")
		}
		c.ADFS.Timeout = d
	}

	if c.SAML.CertPEM, err = readRequiredFile("AUTH_IDP_CERT_FILE"); err != nil {
		return c, err
	}
	if c.SAML.KeyPEM, err = readRequiredFile("AUTH_IDP_KEY_FILE"); err != nil {
		return c, err
	}
	if c.ADFS.SigningCertPEM, err = readOptionalFile("AUTH_IDP_ADFS_SIGNING_CERT_FILE"); err != nil {
		return c, err
	}

	if err := c.validate(); err != nil {
		return c, err
	}
	return c, nil
}

func (c Config) validate() error {
	for name, raw := range map[string]string{
		"AUTH_IDP_PUBLIC_URL":            c.SAML.PublicURL,
		"AUTH_IDP_ENTITY_ID":             c.SAML.EntityID,
		"AUTH_IDP_SP_ENTITY_ID":          c.SAML.SPEntityID,
		"AUTH_IDP_SP_ACS_URL":            c.SAML.ACSURL,
		"AUTH_IDP_ADFS_WSTRUST_URL":      c.ADFS.WSTrustURL,
		"AUTH_IDP_ADFS_RELYING_PARTY_ID": c.ADFS.RelyingPartyID,
	} {
		if raw == "" {
			return fmt.Errorf("%s is required", name)
		}
	}
	for name, raw := range map[string]string{
		"AUTH_IDP_PUBLIC_URL":       c.SAML.PublicURL,
		"AUTH_IDP_ENTITY_ID":        c.SAML.EntityID,
		"AUTH_IDP_SP_ACS_URL":       c.SAML.ACSURL,
		"AUTH_IDP_ADFS_WSTRUST_URL": c.ADFS.WSTrustURL,
	} {
		u, err := url.Parse(raw)
		localHost := u != nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")
		if err != nil || !u.IsAbs() || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && localHost)) {
			return fmt.Errorf("%s must be an absolute HTTPS URL (HTTP is allowed only on localhost)", name)
		}
	}
	if strings.TrimSpace(c.SAML.CertPEM) == "" || strings.TrimSpace(c.SAML.KeyPEM) == "" {
		return errors.New("SAML IdP signing certificate and private key are required")
	}
	if c.SAML.NameIDSource != "email" && c.SAML.NameIDSource != "upn" {
		return errors.New("AUTH_IDP_NAME_ID_SOURCE must be email or upn")
	}
	if c.SAML.NameIDSource == "upn" {
		if c.Directory.URL == "" || c.Directory.BindDN == "" || c.Directory.BindPassword == "" || c.Directory.BaseDN == "" {
			return errors.New("UPN NameID requires AUTH_IDP_LDAP_URL, AUTH_IDP_LDAP_BIND_DN, AUTH_IDP_LDAP_BIND_PASSWORD, and AUTH_IDP_LDAP_BASE_DN")
		}
	}
	if len(c.SAML.EmailClaims) == 0 {
		return errors.New("AUTH_IDP_EMAIL_CLAIMS must contain at least one claim name")
	}
	if _, err := parseCertificate(c.SAML.CertPEM); err != nil {
		return fmt.Errorf("AUTH_IDP_CERT_FILE: %w", err)
	}
	if strings.TrimSpace(c.ADFS.SigningCertPEM) != "" {
		if _, err := parseCertificate(c.ADFS.SigningCertPEM); err != nil {
			return fmt.Errorf("AUTH_IDP_ADFS_SIGNING_CERT_FILE: %w", err)
		}
	}
	return nil
}

func boolEnvCompat(name, legacyName string, fallback bool) (bool, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		raw = strings.TrimSpace(os.Getenv(legacyName))
	}
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s must be true or false", name)
	}
	return value, nil
}

func envFirst(name, legacyName, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	if value := strings.TrimSpace(os.Getenv(legacyName)); value != "" {
		return value
	}
	return fallback
}

func readRequiredFile(envName string) (string, error) {
	path := strings.TrimSpace(os.Getenv(envName))
	if path == "" {
		return "", fmt.Errorf("%s is required", envName)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", envName, err)
	}
	return string(b), nil
}

func readOptionalFile(envName string) (string, error) {
	path := strings.TrimSpace(os.Getenv(envName))
	if path == "" {
		return "", nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", nil
		}
		return "", fmt.Errorf("read %s: %w", envName, err)
	}
	return string(b), nil
}

func readConfiguredOptionalFile(envName string) (string, error) {
	path := strings.TrimSpace(os.Getenv(envName))
	if path == "" {
		return "", nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", envName, err)
	}
	return string(b), nil
}

func parseCertificate(raw string) (*x509.Certificate, error) {
	block, _ := pem.Decode([]byte(raw))
	if block == nil {
		return nil, errors.New("invalid PEM certificate")
	}
	return x509.ParseCertificate(block.Bytes)
}

func env(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func splitClaims(s string) []string {
	var out []string
	for _, value := range strings.Split(s, ",") {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	return out
}
