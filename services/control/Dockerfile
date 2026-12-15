FROM golang:1.26-alpine AS builder

WORKDIR /src
COPY packages/go /packages/go
COPY services/control /src

ENV CGO_ENABLED=0 GOOS=linux
RUN go mod download
RUN go build -trimpath -ldflags="-s -w" -o /out/control ./cmd

FROM alpine:3.22
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=builder /out/control ./control
COPY services/control/config ./config
EXPOSE 4000
CMD ["./control", "--config=config/prod.yaml"]
