.PHONY: init run build

init:
	@if [ -f .env ]; then \
		echo ".env уже существует"; \
	else \
		cp .env.example .env; \
		echo "Создан .env из .env.example. Заполните значения и добавьте сертификаты."; \
	fi

run:
	@if [ ! -f .env ]; then \
		echo "Нет .env. Сначала выполните: make init"; \
		exit 1; \
	fi
	@set -a; . ./.env; set +a; go run ./cmd/sso

build:
	@go build -o ./bin/sso ./cmd/sso
