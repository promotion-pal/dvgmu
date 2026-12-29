FROM golang:1.26-alpine AS build
WORKDIR /src
COPY packages/go packages/go
COPY services/file/go.mod services/file/go.sum services/file/
WORKDIR /src/services/file
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY services/file ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 GOOS=linux go build -o /out/file ./cmd

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata weasyprint font-liberation
RUN --network=none --mount=type=bind,source=services/file/internal/service/render.py,target=/render.py \
    echo '<p>Справка</p>' | python3 -I -B /render.py > /dev/null
WORKDIR /app
COPY --from=build /out/file ./file
COPY services/file/config ./config
COPY services/file/docs ./docs
RUN mkdir -p /data/files
EXPOSE 4000
CMD ["./file", "--config=config/prod.yaml"]
