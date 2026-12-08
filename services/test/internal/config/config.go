package config

import (
	"flag"
	"os"
	"time"

	"github.com/ilyakaznacheev/cleanenv"
)

type Config struct {
	Env                 string         `yaml:"env" env:"ENV" env-default:"local"`
	GRPC                GRPCConfig     `yaml:"grpc"`
	Database            DatabaseConfig `yaml:"database"`
	MDM                 MDMConfig      `yaml:"mdm"`
	FileURL             string         `yaml:"file_url" env:"FILE_URL" env-default:"http://dvgmu_file_api:4000"`
	GatewaySharedSecret string         `env:"GATEWAY_SHARED_SECRET"`
}

type GRPCConfig struct {
	Port           int           `yaml:"port" env:"GRPC_PORT"`
	Timeout        time.Duration `yaml:"timeout" env:"GRPC_TIMEOUT"`
	AllowedOrigins []string      `yaml:"allowed_origins" env:"GRPC_ALLOWED_ORIGINS" env-separator:","`
}

type DatabaseConfig struct {
	Host     string `yaml:"host" env:"DB_HOST" env-default:"dvgmu_test_db"`
	Port     string `yaml:"port" env:"DB_PORT" env-default:"5432"`
	User     string `yaml:"user" env:"DB_USER" env-default:"root"`
	Password string `yaml:"password" env:"DB_PASSWORD"`
	DBName   string `yaml:"dbname" env:"DB_NAME"`
	SSLMode  string `yaml:"sslmode" env:"DB_SSLMODE" env-default:"disable"`
}

type MDMConfig struct {
	URL                  string `yaml:"url" env:"MDM_URL" env-default:"http://dvgmu_mdm_api:4000"`
	InternalServiceToken string `yaml:"internal_service_token" env:"INTERNAL_SERVICE_TOKEN"`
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
