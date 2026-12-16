FROM golang:1.26-alpine AS build

WORKDIR /src
COPY packages/go packages/go
COPY services/test/go.mod services/test/go.sum services/test/
WORKDIR /src/services/test
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY services/test ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -o /out/test ./cmd
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -o /out/test-store-migrate ./cmd/migrate-stores

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=build /out/test ./test
COPY --from=build /out/test-store-migrate ./test-store-migrate
COPY services/test/config ./config
EXPOSE 4000
CMD ["./test", "--config=config/prod.yaml"]
