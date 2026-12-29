FROM node:22-alpine AS fixtures
WORKDIR /src
COPY apps/fesmu/web/src/page/payslips/demo-data.ts apps/fesmu/web/src/page/payslips/model.ts apps/fesmu/web/src/page/payslips/
COPY apps/fesmu/web/src/features/salaria/format.ts apps/fesmu/web/src/features/salaria/format.ts
COPY dev/salaria/events.mjs dev/salaria/events.mjs
COPY apps/fesmu/web/src/page/payroll-analytics/sample.ts apps/fesmu/web/src/page/payroll-analytics/sample.ts
COPY apps/fesmu/web/src/widgets/payroll-analytics/model.ts apps/fesmu/web/src/widgets/payroll-analytics/aggregate.ts apps/fesmu/web/src/widgets/payroll-analytics/demo-data.ts apps/fesmu/web/src/widgets/payroll-analytics/
COPY dev/salaria/payroll-example.mjs dev/salaria/payroll-example.mjs
RUN node --experimental-strip-types dev/salaria/events.mjs > /events.json \
    && node --experimental-strip-types dev/salaria/events.mjs --directory > /directory.csv \
    && node --experimental-strip-types dev/salaria/events.mjs --staff > /staff.csv \
    && node --experimental-strip-types dev/salaria/events.mjs --expected-periods > /expected-periods.csv \
    && node --experimental-strip-types dev/salaria/events.mjs --expected-documents > /expected-documents.csv
RUN for part in units months documents; do node --experimental-strip-types dev/salaria/payroll-example.mjs "$part" > "/example-$part.csv" || exit; done

FROM postgres:17-alpine AS database
COPY apps/fesmu/api/internal/modules/salaria/migrations/*.sql dev/salaria/migrate.sql dev/salaria/category-fixture.sql dev/salaria/staffing-fixture.sql dev/salaria/import-staffing.sql dev/salaria/verified-pdfs.csv dev/salaria/seed.sql dev/salaria/profiles.sql dev/salaria/payroll-access.sql /fixtures/
COPY --from=fixtures /directory.csv /staff.csv /expected-periods.csv /expected-documents.csv /fixtures/
COPY --from=fixtures /example-units.csv /example-months.csv /example-documents.csv /fixtures/
COPY dev/salaria/init.sql /docker-entrypoint-initdb.d/init.sql

FROM golang:1.26-alpine AS mock-build
WORKDIR /src
COPY dev/adfs-mock/go.mod dev/adfs-mock/main.go ./
RUN CGO_ENABLED=0 go build -o /adfs .

FROM alpine:3.20 AS mock
WORKDIR /app
COPY --from=mock-build /adfs /app/adfs
COPY dev/salaria/users.json .
CMD ["./adfs"]

FROM golang:1.26-alpine AS build
WORKDIR /src
COPY packages/go packages/go
COPY packages/authsession packages/authsession
COPY apps/fesmu/api apps/fesmu/api
WORKDIR /src/apps/fesmu/api
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -o /loader ./cmd/salaria-local

FROM database AS migration
COPY --from=build /loader /loader

FROM alpine:3.20 AS exchange
WORKDIR /fixtures
COPY --from=build /loader /loader
COPY --from=fixtures /events.json .
COPY apps/fesmu/web/src/page/payslips/demo-pdf/*.pdf dev/salaria/*.pdf ./
USER nobody
ENTRYPOINT ["/loader"]
CMD ["seed"]

FROM build AS checks
COPY dev/salaria/seed.sql dev/salaria/payroll-access.sql /src/dev/salaria/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go vet ./... && go test ./internal/auth ./internal/config && go test -c -o /tests ./internal/modules/salaria
WORKDIR /src/apps/fesmu/api/internal/modules/salaria
CMD ["/tests","-test.v"]
