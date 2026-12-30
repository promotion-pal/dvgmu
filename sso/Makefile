.PHONY: init run run-docker logs status stop build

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
	-docker rm -f dvgmu-sso >/dev/null 2>&1 || true
	docker run -d --restart unless-stopped --name dvgmu-sso --user "$$(id -u):$$(id -g)" --network host --env-file .env -v "$(CURDIR)/secrets:/app/secrets:ro" dvgmu-sso:local

run-docker:
	@$(MAKE) run

logs:
	docker logs -f --tail 100 dvgmu-sso

status:
	docker ps --filter name=dvgmu-sso --format 'table {{.Names}}\t{{.Status}}'

stop:
	docker stop dvgmu-sso

build:
	@go build -o ./bin/sso ./cmd/sso
