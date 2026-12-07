package config

import (
	"flag"
	"os"
	"time"

	"github.com/ilyakaznacheev/cleanenv"
)

type Config struct {
	Env string `yaml:"env" env:"ENV" env-default:"local"`
	// Reevaluation — минимальный интервал в секундах между двумя оценками
	// с одного IP по одной анкете (защита от накрутки). 0 — проверка отключена,
	// анкету можно проходить сколько угодно раз.
	Reevaluation int            `yaml:"reevaluation" env:"REEVALUATION" env-default:"0"`
	GRPC         GRPCConfig     `yaml:"grpc"`
	Database     DatabaseConfig `yaml:"database"`
}

type GRPCConfig struct {
	Port           int           `yaml:"port" env:"GRPC_PORT"`
	Timeout        time.Duration `yaml:"timeout" env:"GRPC_TIMEOUT"`
	AllowedOrigins []string      `yaml:"allowed_origins" env:"GRPC_ALLOWED_ORIGINS" env-separator:","`
}

type DatabaseConfig struct {
	Host     string `yaml:"host" env:"DB_HOST" env-default:"dvgmu_analytics_db"`
	Port     string `yaml:"port" env:"DB_PORT" env-default:"5432"`
	User     string `yaml:"user" env:"DB_USER" env-default:"postgres"`
	Password string `yaml:"password" env:"DB_PASSWORD"`
	DBName   string `yaml:"dbname" env:"DB_NAME"`
	SSLMode  string `yaml:"sslmode" env:"DB_SSLMODE" env-default:"disable"`
}

func MustLoad() *Config {
	configPath := fetchConfigPath()
	if configPath == "" {
		panic("config path is empty")
	}

	return MustLoadPath(configPath)
}

func MustLoadPath(configPath string) *Config {
	if _, err := os.Stat(configPath); os.IsNotExist(err) {
		panic("config file does not exist: " + configPath)
	}

	var cfg Config

	if err := cleanenv.ReadConfig(configPath, &cfg); err != nil {
		panic("cannot read config: " + err.Error())
	}

	return &cfg
}

func fetchConfigPath() string {
	var res string

	if !flag.Parsed() {
		flag.StringVar(&res, "config", "", "path to config file")
		flag.Parse()
	}

	if res == "" {
		res = os.Getenv("CONFIG_PATH")
	}

	return res
}
