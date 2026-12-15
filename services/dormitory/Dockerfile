FROM golang:1.26-alpine AS build

WORKDIR /src
COPY packages/go packages/go
COPY services/dormitory/go.mod services/dormitory/go.sum services/dormitory/
WORKDIR /src/services/dormitory
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY services/dormitory ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -o /out/dormitory ./cmd

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=build /out/dormitory ./dormitory
COPY services/dormitory/config ./config
EXPOSE 4000
CMD ["./dormitory", "--config=config/prod.yaml"]
