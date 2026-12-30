FROM golang:1.26-alpine AS build
WORKDIR /src
COPY packages/go packages/go
COPY services/salaria services/salaria
WORKDIR /src/services/salaria
RUN CGO_ENABLED=0 go build -mod=readonly -o /salaria ./cmd
FROM alpine:3.23
RUN apk add --no-cache ca-certificates tzdata
COPY --from=build /salaria /usr/local/bin/salaria
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/salaria"]
