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
	@docker network inspect traefik-network >/dev/null 2>&1 || { echo "Сеть traefik-network не найдена"; exit 1; }
	@set -eu; \
	AUTH_IDP_HOST=$$(grep -m1 '^AUTH_IDP_PUBLIC_URL=' .env | cut -d= -f2- | sed -E 's#^https?://##; s#/.*##'); \
	DNS_1=$$(grep -m1 '^AUTH_IDP_ADFS_DNS_1=' .env | cut -d= -f2-); \
	DNS_2=$$(grep -m1 '^AUTH_IDP_ADFS_DNS_2=' .env | cut -d= -f2-); \
	if [ -z "$$AUTH_IDP_HOST" ]; then echo "AUTH_IDP_PUBLIC_URL не задан в .env"; exit 1; fi; \
	DNS_ARGS=""; \
	if [ -n "$$DNS_1" ]; then DNS_ARGS="$$DNS_ARGS --dns=$$DNS_1"; fi; \
	if [ -n "$$DNS_2" ]; then DNS_ARGS="$$DNS_ARGS --dns=$$DNS_2"; fi; \
	docker build -t dvgmu-sso:local .; \
	docker rm -f dvgmu-sso >/dev/null 2>&1 || true; \
	docker run -d --restart unless-stopped --name dvgmu-sso --user "$$(id -u):$$(id -g)" --network traefik-network $$DNS_ARGS --env-file .env -v "$(CURDIR)/secrets:/app/secrets:ro" \
		--label traefik.enable=true \
		--label traefik.docker.network=traefik-network \
		--label "traefik.http.routers.dvgmu-sso.rule=Host(\`$$AUTH_IDP_HOST\`)" \
		--label traefik.http.routers.dvgmu-sso.entrypoints=websecure \
		--label traefik.http.routers.dvgmu-sso.tls=true \
		--label traefik.http.routers.dvgmu-sso.tls.certresolver=letsencrypt \
		--label traefik.http.routers.dvgmu-sso.service=dvgmu-sso \
		--label traefik.http.services.dvgmu-sso.loadbalancer.server.port=4000 \
		dvgmu-sso:local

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
