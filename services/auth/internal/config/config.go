package config

import (
	"os"
	"time"
)

type Config struct {
	RuntimeEnv                string
	Port                      string
	Provider                  string
	JWTSecret                 string
	JWTIssuer                 string
	MDMURL                    string
	MDMInternalToken          string
	NotificationURL           string
	NotificationInternalToken string
	PortalURL                 string
	CookieSecure              bool
	CookieDomain              string
	ADFSMode                  string
	ADFSWSTrustURL            string
	ADFSRelyingParty          string
	ADFSUPNSuffix             string
	ADFSCACertFile            string
	ADFSInsecureSkipVerify    bool
	ADFSTimeout               time.Duration
	ADFSMockPassword          string
	Database                  Database
}

type Database struct {
	Host     string
	Port     string
	User     string
	Password string
	Name     string
	SSLMode  string
}

func Load() Config {
	return Config{
		RuntimeEnv:                env("AUTH_RUNTIME_ENV", "local"),
		Port:                      env("AUTH_PORT", "4000"),
		Provider:                  env("AUTH_PROVIDER", "auth-test-db"),
		JWTSecret:                 os.Getenv("JWT_SECRET"),
		JWTIssuer:                 env("JWT_ISSUER", "dvgmu-auth"),
		MDMURL:                    env("AUTH_MDM_URL", "http://dvgmu_mdm_api:4000"),
		MDMInternalToken:          os.Getenv("AUTH_MDM_INTERNAL_TOKEN"),
		NotificationURL:           env("AUTH_NOTIFICATION_URL", "http://dvgmu_notification_api_prod:4000"),
		NotificationInternalToken: os.Getenv("AUTH_NOTIFICATION_INTERNAL_TOKEN"),
		PortalURL:                 env("AUTH_PORTAL_URL", "http://localhost:5173"),
		CookieSecure:              envBool("AUTH_COOKIE_SECURE", os.Getenv("ENV") == "production"),
		CookieDomain:              os.Getenv("AUTH_COOKIE_DOMAIN"),
		ADFSMode:                  env("AUTH_ADFS_MODE", "ws-trust"),
		ADFSWSTrustURL:            os.Getenv("AUTH_ADFS_WSTRUST_URL"),
		ADFSRelyingParty:          os.Getenv("AUTH_ADFS_RELYING_PARTY_ID"),
		ADFSUPNSuffix:             os.Getenv("AUTH_ADFS_UPN_SUFFIX"),
		ADFSCACertFile:            os.Getenv("AUTH_ADFS_CA_FILE"),
		ADFSInsecureSkipVerify:    envBool("AUTH_ADFS_INSECURE_SKIP_VERIFY", false),
		ADFSTimeout:               envDuration("AUTH_ADFS_TIMEOUT", 10*time.Second),
		ADFSMockPassword:          os.Getenv("AUTH_ADFS_MOCK_PASSWORD"),
		Database: Database{
			Host:     env("DB_HOST", "dvgmu_auth_db"),
			Port:     env("DB_PORT", "5432"),
			User:     env("DB_USER", "root"),
			Password: env("DB_PASSWORD", "password"),
			Name:     env("DB_NAME", "dvgmu_auth_db"),
			SSLMode:  env("DB_SSLMODE", "disable"),
		},
	}
}

func envDuration(key string, fallback time.Duration) time.Duration {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := time.ParseDuration(value)
	if err != nil {
		return fallback
	}
	return parsed
}

func envBool(key string, fallback bool) bool {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value == "true" || value == "1"
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
