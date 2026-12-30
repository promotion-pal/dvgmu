FROM golang:1.26.4-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/sso ./cmd/sso

FROM alpine:3.22
RUN apk add --no-cache ca-certificates && addgroup -S auth && adduser -S -G auth auth
WORKDIR /app
COPY --from=build /out/sso /usr/local/bin/sso
USER auth
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/sso"]
