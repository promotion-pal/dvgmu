FROM golang:1.26-alpine AS build

WORKDIR /src
COPY packages/go packages/go
COPY services/purchase/go.mod services/purchase/go.sum services/purchase/
WORKDIR /src/services/purchase
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY services/purchase ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -o /out/purchase ./cmd

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=build /out/purchase ./purchase
COPY services/purchase/config ./config
EXPOSE 4000
CMD ["./purchase", "--config=config/prod.yaml"]
