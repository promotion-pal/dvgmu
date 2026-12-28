package config

import (
	"flag"
	"os"
	"time"

	"github.com/ilyakaznacheev/cleanenv"
)

type Config struct {
	Env        string           `yaml:"env" env:"ENV" env-default:"local"`
	GRPC       GRPCConfig       `yaml:"grpc"`
	Database   DatabaseConfig   `yaml:"database"`
	Auth       AuthConfig       `yaml:"auth"`
	Facilities FacilitiesConfig `yaml:"facilities"`
}

type FacilitiesConfig struct {
	URL       string `yaml:"url" env:"TASKS_FACILITIES_URL"`
	ReadToken string `yaml:"read_token" env:"TASKS_FACILITIES_READ_TOKEN"`
}

type AuthConfig struct {
	GatewaySharedSecret string `yaml:"gateway_shared_secret" env:"GATEWAY_SHARED_SECRET"`
	MDMURL              string `yaml:"mdm_url" env:"TASKS_MDM_URL"`
	MDMInternalToken    string `yaml:"mdm_internal_token" env:"TASKS_MDM_INTERNAL_TOKEN"`
}

type GRPCConfig struct {
	Host    string        `yaml:"host" env:"GRPC_HOST" env-default:"127.0.0.1"`
	Port    int           `yaml:"port" env:"GRPC_PORT"`
	Timeout time.Duration `yaml:"timeout" env:"GRPC_TIMEOUT"`
}

type DatabaseConfig struct {
	Host     string `yaml:"host" env:"DB_HOST" env-default:"localhost"`
	Port     string `yaml:"port" env:"DB_PORT" env-default:"5432"`
	User     string `yaml:"user" env:"DB_USER" env-default:"postgres"`
	Password string `yaml:"password" env:"DB_PASSWORD"`
	DBName   string `yaml:"dbname" env:"DB_NAME"`
	SSLMode  string `yaml:"sslmode" env:"DB_SSLMODE" env-default:"disable"`
}

func MustLoad() *Config {
	path := os.Getenv("CONFIG_PATH")
	if path == "" {
		flag.StringVar(&path, "config", "", "configuration file path")
		flag.Parse()
	}
	if path == "" {
		path = "config/local.yaml"
	}
	if _, err := os.Stat(path); err != nil {
		panic("config file does not exist: " + path)
	}
	var cfg Config
	if err := cleanenv.ReadConfig(path, &cfg); err != nil {
		panic("cannot read config: " + err.Error())
	}
	return &cfg
}
