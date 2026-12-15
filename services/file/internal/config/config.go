package config

import (
	"flag"
	"os"
	"time"

	"github.com/ilyakaznacheev/cleanenv"
)

type Config struct {
	GRPC struct {
		Port    int           `yaml:"port" env:"GRPC_PORT"`
		Timeout time.Duration `yaml:"timeout" env:"GRPC_TIMEOUT"`
	} `yaml:"grpc"`
	Database struct {
		Host     string `yaml:"host" env:"DB_HOST" env-default:"dvgmu_file_db"`
		Port     string `yaml:"port" env:"DB_PORT" env-default:"5432"`
		User     string `yaml:"user" env:"DB_USER" env-default:"root"`
		Password string `yaml:"password" env:"DB_PASSWORD"`
		Name     string `yaml:"dbname" env:"DB_NAME"`
		SSLMode  string `yaml:"sslmode" env:"DB_SSLMODE" env-default:"disable"`
	} `yaml:"database"`
	StoragePath   string `yaml:"storage_path" env:"FILE_STORAGE_PATH" env-default:"./storage"`
	MDMURL        string `yaml:"mdm_url" env:"FILE_MDM_URL" env-default:"http://dvgmu_mdm_api:4000"`
	GatewaySecret string `env:"GATEWAY_SHARED_SECRET"`
	InternalToken string `env:"INTERNAL_SERVICE_TOKEN"`
}

func MustLoad() *Config {
	path := os.Getenv("CONFIG_PATH")
	if path == "" {
		flag.StringVar(&path, "config", "config/local.yaml", "configuration file")
		flag.Parse()
	}
	var cfg Config
	if err := cleanenv.ReadConfig(path, &cfg); err != nil {
		panic("cannot read file service config: " + err.Error())
	}
	return &cfg
}
