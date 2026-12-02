FROM golang:1.26-alpine AS build

WORKDIR /src
COPY packages/go packages/go
COPY services/facilities/api/go.mod services/facilities/api/go.sum services/facilities/api/
WORKDIR /src/services/facilities/api
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY services/facilities/api ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -o /out/facilities ./cmd

FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=build /out/facilities ./facilities
COPY services/facilities/api/config ./config
USER 65534:65534

EXPOSE 4000
CMD ["./facilities", "--config=config/prod.yaml"]
