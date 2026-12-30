.PHONY: init run run-docker build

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
	docker build -t dvgmu-sso:local .
	docker run --rm --name dvgmu-sso --user "$$(id -u):$$(id -g)" --network host --env-file .env -v "$(CURDIR)/secrets:/app/secrets:ro" dvgmu-sso:local

run-docker:
	@$(MAKE) run

build:
	@go build -o ./bin/sso ./cmd/sso
